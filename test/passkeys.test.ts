import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, type Client } from './helpers.ts';
import { Authenticator } from './authenticator.ts';
import { fakeProvider, oidcEnv } from './fake-oidc.ts';

const env = { PUBLIC_URL: 'https://recipes.test' };
const PW = 'pw-good-pass1';
const world = (e: Record<string, string> = env) => setup({}, e);

async function cook(t: ReturnType<typeof setup>, name = 'admin') {
  const c = t.client();
  assert.equal((await c.post('/api/signup', { name, password: PW })).status, 201);
  return c;
}
// Registers a passkey for the signed-in Cook, proving it with the password (or a given proof).
async function addPasskey(c: Client, a = new Authenticator(), proof: any = { password: PW }, name = 'Phone') {
  const { body } = await c.post('/api/passkeys/register-options');
  const r = await c.post('/api/passkeys', { flow: body.flow, response: a.register(body.options), name, proof });
  return { a, r };
}
async function signInWith(t: ReturnType<typeof setup>, a: Authenticator) {
  const c = t.client();
  const { body } = await c.post('/api/auth/passkey/options');
  const r = await c.post('/api/auth/passkey/login', { flow: body.flow, response: a.assert(body.options) });
  return { c, r };
}

test('a software authenticator registers, signs in, and the counter moves', async () => {
  const t = world(), c = await cook(t);
  const { a, r } = await addPasskey(c);
  assert.equal(r.status, 201);
  const [p] = (await c.get('/api/passkeys')).body;
  assert.deepEqual([p.name, p.lastUsedAt], ['Phone', null]);
  const { c: fresh, r: login } = await signInWith(t, a);
  assert.equal(login.status, 200);
  assert.equal((await fresh.get('/api/me')).body.name, 'admin');
  assert.equal((t.app.db.prepare('SELECT counter FROM passkeys').get() as any).counter, 1);
  assert.ok((await c.get('/api/passkeys')).body[0].lastUsedAt);
  await signInWith(t, a);
  assert.equal((t.app.db.prepare('SELECT counter FROM passkeys').get() as any).counter, 2);
});

test('a replayed flow, a wrong key, a replayed counter and a removed Cook are refused', async () => {
  const t = world(), c = await cook(t);
  const { a } = await addPasskey(c);
  const o = (await t.client().post('/api/auth/passkey/options')).body, anon = t.client();
  const resp = a.assert(o.options);
  assert.equal((await anon.post('/api/auth/passkey/login', { flow: o.flow, response: resp })).status, 200);
  assert.equal((await anon.post('/api/auth/passkey/login', { flow: o.flow, response: resp })).status, 400); // flow is single use
  const o2 = (await anon.post('/api/auth/passkey/options')).body;
  assert.equal((await anon.post('/api/auth/passkey/login', { flow: o2.flow, response: new Authenticator().assert(o2.options, { id: a.credentialId }) })).status, 401);
  const o3 = (await anon.post('/api/auth/passkey/options')).body;
  assert.equal((await anon.post('/api/auth/passkey/login', { flow: o3.flow, response: a.assert({ challenge: 'bogus' }) })).status, 401);
  a.counter = 0; // a clone that replays an old counter
  const o4 = (await anon.post('/api/auth/passkey/options')).body;
  assert.equal((await anon.post('/api/auth/passkey/login', { flow: o4.flow, response: a.assert(o4.options) })).status, 401);
  a.counter = 10;
  t.app.db.prepare('UPDATE users SET removed = 1').run();
  assert.equal((await signInWith(t, a)).r.status, 401);
});

test('a 21st passkey is refused', async () => {
  const t = world(), c = await cook(t);
  for (let i = 0; i < 19; i++) assert.equal((await addPasskey(c, new Authenticator(), { password: PW }, `k${i}`)).r.status, 201);
  const late = (await c.post('/api/passkeys/register-options')).body, a21 = new Authenticator();
  assert.equal((await addPasskey(c)).r.status, 201); // the 20th
  assert.equal((await c.post('/api/passkeys', { flow: late.flow, response: a21.register(late.options), proof: { password: PW } })).status, 409);
  assert.equal((await c.post('/api/passkeys/register-options')).status, 409);
  assert.equal((await c.get('/api/passkeys')).body.length, 20);
});

test('adding, removing or making a device code without fresh proof gets 403, and a wrong password counts as a failure', async () => {
  const t = world(), c = await cook(t);
  const { a } = await addPasskey(c);
  const id = a.credentialId;
  for (const proof of [null, {}, { password: 'nope-nope-nope' }]) {
    assert.equal((await addPasskey(c, new Authenticator(), proof)).r.status, 403);
    assert.equal((await c.post(`/api/passkeys/${id}/remove`, { proof })).status, 403);
    assert.equal((await c.post('/api/passkeys/device-code', { proof })).status, 403);
  }
  assert.equal((await c.get('/api/passkeys')).body.length, 1);
  assert.equal((await c.patch(`/api/passkeys/${id}`, { name: 'Laptop' })).status, 200); // renaming needs no proof
  assert.equal((await c.get('/api/passkeys')).body[0].name, 'Laptop');
});

test('a passkey assertion is fresh proof, once, and only for that Cook', async () => {
  const t = world(), c = await cook(t);
  const { a } = await addPasskey(c);
  const prove = async (action = 'add') => { const { body } = await c.post('/api/passkeys/proof-options', { action }); return { flow: body.flow, response: a.assert(body.options) }; };
  const p = await prove();
  assert.equal((await addPasskey(c, new Authenticator(), p)).r.status, 201);
  assert.equal((await addPasskey(c, new Authenticator(), p)).r.status, 403); // the flow was spent
  const other = t.client();
  await other.post('/api/signup', { name: 'bo', password: PW, invite: (await c.post('/api/invites')).body.token });
  assert.equal((await other.post('/api/passkeys/device-code', { proof: p })).status, 403);
  assert.equal((await other.post('/api/passkeys/proof-options', { action: 'add' })).status, 409); // bo has no passkey: use the password
});

test('the last way in cannot be removed; with a password, a passkey can', async () => {
  const t = world(), c = await cook(t);
  const { a } = await addPasskey(c);
  const b = (await addPasskey(c)).a;
  assert.equal((await c.post(`/api/passkeys/${a.credentialId}/remove`, { proof: { password: PW } })).status, 200);
  assert.equal((await c.post(`/api/passkeys/${b.credentialId}/remove`, { proof: { password: PW } })).status, 200); // the password remains
  // a passkey-only Cook: the last passkey stays
  const inv = (await c.post('/api/invites')).body.token, anon = t.client();
  const o = (await anon.post('/api/auth/passkey/signup-options', { name: 'Pia', invite: inv })).body;
  const pia = new Authenticator();
  assert.equal((await anon.post('/api/auth/passkey/signup', { flow: o.flow, response: pia.register(o.options) })).status, 201);
  const gone = await anon.post(`/api/passkeys/${pia.credentialId}/remove`, { proof: { password: PW } });
  assert.equal(gone.status, 403); // she has no password to prove with
  const { body } = await anon.post('/api/passkeys/proof-options', { action: 'remove' });
  const r = await anon.post(`/api/passkeys/${pia.credentialId}/remove`, { proof: { flow: body.flow, response: pia.assert(body.options) } });
  assert.equal(r.status, 409);
  assert.equal((await anon.get('/api/passkeys')).body.length, 1);
});

test('invite sign-up with a passkey: needs an invite (not the first Cook), spends it, and signs in', async () => {
  const t = world(), anon = t.client();
  const first = new Authenticator();
  const o = (await anon.post('/api/auth/passkey/signup-options', { name: 'Ann' })).body; // first Cook: no invite needed
  const made = await anon.post('/api/auth/passkey/signup', { flow: o.flow, response: first.register(o.options), passkeyName: 'Ann phone' });
  assert.deepEqual([made.status, made.body.role], [201, 'admin']);
  assert.equal((await anon.get('/api/me')).body.hasPassword, false);
  assert.equal((await t.client().post('/api/auth/passkey/signup-options', { name: 'Bob' })).status, 403);
  const inv = (await anon.post('/api/invites')).body.token, b = t.client(), bob = new Authenticator();
  assert.equal((await b.post('/api/auth/passkey/signup-options', { name: 'ann', invite: inv })).status, 409); // names are unique ignoring case
  const ob = (await b.post('/api/auth/passkey/signup-options', { name: 'Bob', invite: inv })).body;
  assert.equal((await b.post('/api/auth/passkey/signup', { flow: ob.flow, response: bob.register(ob.options) })).body.role, 'cook');
  assert.equal((await t.client().post('/api/auth/passkey/signup-options', { name: 'Cy', invite: inv })).status, 403); // spent
  assert.equal((await signInWith(t, bob)).r.body.name, 'Bob');
});

test('a device code registers one passkey, once, and never opens a session', async () => {
  const t = world(), c = await cook(t);
  const { body } = await c.post('/api/passkeys/device-code', { proof: { password: PW } });
  assert.match(body.code, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){2}$/);
  assert.equal(JSON.stringify(t.app.db.prepare('SELECT * FROM device_codes').all()).includes(body.code.replaceAll('-', '')), false); // only the hash is stored
  const anon = t.client(), phone = new Authenticator();
  const o = await anon.post('/api/auth/device-code/options', { code: body.code.toLowerCase().replaceAll('-', ' ') });
  assert.equal(o.status, 200);
  const done = await anon.post('/api/auth/device-code/redeem', { flow: o.body.flow, response: phone.register(o.body.options), name: 'New phone' });
  assert.equal(done.status, 201);
  assert.equal((await anon.get('/api/me')).status, 401); // no session
  assert.equal((await anon.post('/api/auth/device-code/options', { code: body.code })).status, 404); // single use
  assert.deepEqual((await c.get('/api/passkeys')).body.map((p: any) => p.name), ['New phone']);
  assert.equal((await signInWith(t, phone)).r.status, 200);
});

test('a device code expires after 10 minutes and is voided by a newer one, sign out everywhere or a new password', async () => {
  const t = world(), c = await cook(t), anon = t.client();
  const make = async () => (await c.post('/api/passkeys/device-code', { proof: { password: PW } })).body.code;
  const redeemable = async (code: string) => (await anon.post('/api/auth/device-code/options', { code })).status === 200;
  const old = await make(), newer = await make();
  assert.equal(await redeemable(old), false);
  assert.equal(await redeemable(newer), true);
  t.app.db.prepare('UPDATE device_codes SET expires_at = ?').run(Date.now() - 1);
  assert.equal(await redeemable(newer), false);
  let code = await make();
  await c.post('/api/logout-all');
  assert.equal(await redeemable(code), false);
  const c2 = t.client();
  await c2.post('/api/login', { name: 'admin', password: PW });
  code = (await c2.post('/api/passkeys/device-code', { proof: { password: PW } })).body.code;
  await c2.post('/api/me/password', { current: PW, next: 'another-good-pass2' });
  assert.equal(await redeemable(code), false);
});

test('wrong device codes hit the sign-in throttle', async () => {
  const t = world(), anon = t.client();
  let last = 0;
  for (let i = 0; i < 25; i++) last = (await anon.post('/api/auth/device-code/options', { code: 'AAAA-AAAA-AAAA' })).status;
  assert.equal(last, 429);
});

test('passkeys need an https PUBLIC_URL, and password and OIDC sign-in are unchanged', async () => {
  const off = setup({}, { PUBLIC_URL: 'http://100.84.52.70:3000' }), c = await cook(off);
  assert.equal((await off.client().get('/api/auth/config')).body.passkeys, false);
  assert.equal((await c.post('/api/passkeys/register-options')).status, 409);
  assert.equal((await off.client().post('/api/auth/passkey/options')).status, 409);
  assert.equal((await off.client().post('/api/login', { name: 'admin', password: PW })).status, 200);
  const idp = fakeProvider(), t = setup({ fetch: idp.fetch }, oidcEnv()), amy = t.client();
  const start = (await amy.get('/api/auth/oidc/start')).headers.get('location')!;
  await amy.get(idp.approve(start, { sub: 's1', preferred_username: 'amy', name: 'Amy', email: 'a@x.io', email_verified: true, groups: ['recipes-users'] }));
  assert.equal((await amy.get('/api/me')).body.name, 'amy');
  // an OIDC-only Cook has no password and no passkey to prove it with yet, so an Admin's reset link comes first
  assert.equal((await addPasskey(amy)).r.status, 403);
});

test('passkey events reach the activity log without secrets', async () => {
  const t = world(), c = await cook(t);
  const { a } = await addPasskey(c);
  await signInWith(t, a);
  const kinds = (await c.get('/api/audit')).body.events.map((e: any) => e.kind);
  assert.ok(kinds.includes('auth.passkey.add') && kinds.filter((k: string) => k === 'auth.login.ok').length >= 1);
  assert.equal(JSON.stringify((await c.get('/api/audit')).body).includes(a.credentialId), false);
});

test('API tokens cannot reach passkey routes', async () => {
  const t = world(), c = await cook(t);
  const { token } = (await c.post('/api/tokens', { name: 't', scopes: { recipes: 'change' } })).body;
  for (const [m, p] of [['GET', '/api/token/passkeys'], ['POST', '/api/token/passkeys/device-code']]) {
    const res = await t.app.fetch(new Request('http://test' + p, { method: m, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: m === 'POST' ? '{}' : undefined }));
    assert.equal(res.status, 403);
  }
});

test('one address cannot use up the pending passkey steps for everyone', async () => {
  const t = world(), owner = await cook(t);
  await addPasskey(owner);
  const flood = t.client();
  let last = 0;
  for (let i = 0; i < 11; i++) last = (await flood.post('/api/auth/passkey/options')).status;
  assert.equal(last, 429);
  assert.equal((await t.client().post('/api/auth/passkey/options')).status, 429); // same address is capped...
  const other = await t.app.fetch(new Request('http://test/api/auth/passkey/options', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: '{}' }), '203.0.113.9');
  assert.equal(other.status, 200); // ...another address is not
});

test('a passkey prompt made for one action cannot be spent on another', async () => {
  const t = world(), c = await cook(t);
  const { a } = await addPasskey(c);
  const { body } = await c.post('/api/passkeys/proof-options', { action: 'add' });
  const proof = { flow: body.flow, response: a.assert(body.options) };
  assert.equal((await c.post(`/api/passkeys/${a.credentialId}/remove`, { proof })).status, 403);
  assert.equal((await c.post('/api/passkeys/proof-options', { action: 'bogus' })).status, 400);
});

test('removing a Cook voids their device code, and a failed proof is not logged as a failed sign-in', async () => {
  const t = world(), c = await cook(t);
  const inv = (await c.post('/api/invites')).body.token, bo = t.client();
  await bo.post('/api/signup', { name: 'bo', password: PW, invite: inv });
  const code = (await bo.post('/api/passkeys/device-code', { proof: { password: PW } })).body.code;
  const id = (t.app.db.prepare("SELECT id FROM users WHERE name = 'bo'").get() as any).id;
  await c.del(`/api/users/${id}`);
  await c.post(`/api/users/${id}/restore`);
  assert.equal((await t.client().post('/api/auth/device-code/options', { code })).status, 404);
  const { a } = await addPasskey(c);
  const { body } = await c.post('/api/passkeys/proof-options', { action: 'add' });
  await c.post('/api/passkeys', { flow: body.flow, response: new Authenticator().assert(body.options, { id: a.credentialId }), proof: { flow: body.flow, response: {} } });
  const kinds = (await c.get('/api/audit')).body.events.map((e: any) => e.kind);
  assert.ok(kinds.includes('auth.proof.fail') && !kinds.includes('auth.login.fail'));
});
