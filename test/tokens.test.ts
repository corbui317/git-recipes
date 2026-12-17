import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, adminClient, pancakes } from './helpers.ts';

type App = { fetch(r: Request): Promise<Response> };
// A script: bearer only, no cookie, no origin header.
const call = async (app: App, token: string | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
  const headers: Record<string, string> = { ...extra };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await app.fetch(new Request('http://test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  const t = await res.text();
  let json: any = t; try { json = JSON.parse(t); } catch {}
  return { status: res.status, body: json };
};
const see = { recipes: 'see', cooklog: 'see', shopping: 'see', favourites: 'see' };
const change = { recipes: 'change', cooklog: 'change', shopping: 'change', favourites: 'change' };

async function world(scopes: object = change) {
  const { t, admin } = await adminClient();
  const { body: r } = await admin.post('/api/recipes', pancakes());
  const made = await admin.post('/api/tokens', { name: 'script', scopes });
  return { t, admin, rid: r.id as number, token: made.body.token as string, made };
}

test('a token is made on Settings, shown once, and only its hash is stored', async () => {
  const { t, admin, made, token } = await world();
  assert.equal(made.status, 201);
  assert.match(token, /^grt_[0-9a-f]{64}$/);
  const list = await admin.get('/api/tokens');
  assert.equal(list.body.length, 1);
  assert.equal(JSON.stringify(list.body).includes(token), false);
  const row = t.app.db.prepare('SELECT * FROM api_tokens').get() as any;
  assert.equal(JSON.stringify(row).includes(token.slice(4)), false);
  assert.match(row.token_hash, /^[0-9a-f]{64}$/);
});

test('token creation is validated', async () => {
  const { admin } = await world();
  assert.equal((await admin.post('/api/tokens', { name: 'x', scopes: { recipes: 'off' } })).status, 400);
  assert.equal((await admin.post('/api/tokens', { name: 'x', scopes: { recipes: 'owner' } })).status, 400);
  assert.equal((await admin.post('/api/tokens', { name: '', scopes: see })).status, 400);
  assert.equal((await admin.post('/api/tokens', { name: 'x', scopes: see, days: 0 })).status, 400);
});

test('a token reads and writes within its scopes, as a plain Cook', async () => {
  const { t, rid, token } = await world();
  const me = await call(t.app, token, 'GET', '/api/token/me');
  assert.equal(me.body.name, 'admin');
  assert.equal((await call(t.app, token, 'GET', '/api/token/recipes')).body.length, 1);
  const put = await call(t.app, token, 'PUT', `/api/token/recipes/${rid}`, { content: { ...pancakes(), title: 'Better pancakes' }, note: 'tweak' });
  assert.equal(put.status, 200);
  assert.equal((await call(t.app, token, 'GET', `/api/token/recipes/${rid}`)).body.content.title, 'Better pancakes');
  assert.equal((await call(t.app, token, 'POST', `/api/token/recipes/${rid}/cooklog`, { note: 'tasty' })).status, 201);
  assert.equal((await call(t.app, token, 'POST', '/api/token/shopping/items', { text: 'eggs' })).status, 201);
  assert.equal((await call(t.app, token, 'PUT', `/api/token/recipes/${rid}/favourite`, {})).status, 200);
});

test('a token cannot reach admin routes, recipe delete, contributors, Settings or token management', async () => {
  const { t, rid, token } = await world();
  for (const [m, p, b] of [
    ['GET', '/api/token/users'], ['POST', '/api/token/invites', {}], ['GET', '/api/token/audit'], ['DELETE', '/api/token/audit'],
    ['DELETE', `/api/token/recipes/${rid}`], ['PUT', `/api/token/recipes/${rid}/contributors/1`], ['PATCH', '/api/token/me', { name: 'x' }],
    ['POST', '/api/token/me/password', { current: 'a', next: 'b' }], ['PATCH', '/api/token/settings/server', {}], ['GET', '/api/token/tokens'],
    ['POST', '/api/token/tokens', { name: 'x', scopes: change }], ['POST', '/api/token/logout-all', {}],
  ] as [string, string, unknown?][]) {
    const r = await call(t.app, token, m, p, b);
    assert.equal(r.status, 403, `${m} ${p}`);
  }
  assert.ok(t.app.db.prepare("SELECT 1 FROM audit WHERE kind = 'token.refused'").get());
});

test('a token cannot act beyond its scopes', async () => {
  const { t, rid, token } = await world(see);
  assert.equal((await call(t.app, token, 'GET', `/api/token/recipes/${rid}`)).status, 200);
  assert.equal((await call(t.app, token, 'GET', '/api/token/shopping')).status, 200);
  const w = await call(t.app, token, 'PUT', `/api/token/recipes/${rid}`, { content: pancakes(), note: 'n' });
  assert.equal(w.status, 403);
  assert.match(w.body.error, /recipes: change/);
  assert.equal((await call(t.app, token, 'POST', '/api/token/shopping/items', { text: 'x' })).status, 403);
  assert.equal((await call(t.app, token, 'PUT', `/api/token/recipes/${rid}/favourite`, {})).status, 403);
});

test('a favourites-only token lists only favourites', async () => {
  const { t, admin } = await world();
  const { body: { token } } = await admin.post('/api/tokens', { name: 'fav', scopes: { favourites: 'see' } });
  assert.equal((await call(t.app, token, 'GET', '/api/token/recipes')).status, 403);
  assert.equal((await call(t.app, token, 'GET', '/api/token/recipes?favourites=1')).status, 200);
});

test('a recipes-only token cannot read the favourites list', async () => {
  const { t, admin } = await world();
  const { body: { token } } = await admin.post('/api/tokens', { name: 'rec', scopes: { recipes: 'see' } });
  assert.equal((await call(t.app, token, 'GET', '/api/token/recipes')).status, 200);
  assert.equal((await call(t.app, token, 'GET', '/api/token/recipes?favourites=1')).status, 403);
});

test('a token stops working on revoke, expiry, sign out everywhere, a password change, and removal', async () => {
  const w = await world();
  const ok = (tok: string) => call(w.t.app, tok, 'GET', '/api/token/me').then((r) => r.status);
  const mk = async (c: any, name = 't') => (await c.post('/api/tokens', { name, scopes: see })).body;
  // revoke
  const a = await mk(w.admin);
  assert.equal(await ok(a.token), 200);
  await w.admin.del(`/api/tokens/${a.id}`);
  assert.equal(await ok(a.token), 401);
  // expiry
  const b = await mk(w.admin);
  w.t.app.db.prepare('UPDATE api_tokens SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), b.id);
  assert.equal(await ok(b.token), 401);
  // password change
  const c = await mk(w.admin);
  assert.equal((await w.admin.post('/api/me/password', { current: 'pw-good-pass1', next: 'another-good-pass2' })).status, 200);
  assert.equal(await ok(c.token), 401);
  // sign out everywhere
  const d = await mk(w.admin);
  assert.equal(await ok(d.token), 200);
  await w.admin.post('/api/logout-all');
  assert.equal(await ok(d.token), 401);
  // removal
  const admin2 = w.t.client();
  await admin2.post('/api/login', { name: 'admin', password: 'another-good-pass2' });
  const { body: inv } = await admin2.post('/api/invites');
  const cook = w.t.client();
  await cook.post('/api/signup', { name: 'sam', password: 'pw-good-pass1', invite: inv.token });
  const e = await mk(cook);
  assert.equal(await ok(e.token), 200);
  const id = (await admin2.get('/api/users')).body.find((u: any) => u.name === 'sam').id;
  await admin2.del(`/api/users/${id}`);
  assert.equal(await ok(e.token), 401);
});

test('a bearer is the only credential on token routes, and is never a session elsewhere', async () => {
  const { t, admin, token } = await world();
  const withCookie = await call(t.app, token, 'GET', '/api/token/me', undefined, { cookie: admin.cookie });
  assert.equal(withCookie.status, 401);
  assert.equal((await call(t.app, null, 'GET', '/api/token/me')).status, 401);
  assert.equal((await call(t.app, 'grt_' + '0'.repeat(64), 'GET', '/api/token/me')).status, 401);
  // a bearer on a Cook-level route does nothing
  assert.equal((await call(t.app, token, 'GET', '/api/me')).status, 401);
  assert.equal((await call(t.app, token, 'GET', '/api/recipes')).status, 401);
});

test('token writes still need JSON, and bad tokens are throttled', async () => {
  const { t, token } = await world();
  const res = await t.app.fetch(new Request('http://test/api/token/shopping/items', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' }, body: '{"text":"x"}' }));
  assert.equal(res.status, 415);
  let last = 0;
  for (let i = 0; i < 25; i++) last = (await call(t.app, 'grt_' + 'f'.repeat(64), 'GET', '/api/token/me')).status;
  assert.equal(last, 429);
  // ...but sign-in from the same address is not affected
  const c = t.client();
  assert.equal((await c.post('/api/login', { name: 'admin', password: 'pw-good-pass1' })).status, 200);
});

test('the activity log records token events, never the token', async () => {
  const { t, admin, token } = await world();
  await call(t.app, token, 'POST', '/api/token/shopping/items', { text: 'milk' });
  await call(t.app, token, 'GET', '/api/token/users');
  const { body: { id } } = await admin.post('/api/tokens', { name: 'gone', scopes: see });
  await admin.del(`/api/tokens/${id}`);
  const log = JSON.stringify((await admin.get('/api/audit')).body);
  for (const k of ['token.create', 'token.write', 'token.refused', 'token.revoke']) assert.ok(log.includes(k), k);
  assert.equal(log.includes(token), false);
  assert.equal(log.includes(token.slice(4)), false);
});
