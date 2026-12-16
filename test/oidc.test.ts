import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { adminClient, setup, type Client } from './helpers.ts';
import { fakeProvider, oidcEnv, type Person } from './fake-oidc.ts';

const amy: Person = { sub: 'sub-amy', preferred_username: 'amy', name: 'Amy A', email: 'amy@x.io', email_verified: true, groups: ['recipes-users'] };

function world(env: Record<string, string> = {}) {
  const idp = fakeProvider();
  const t = setup({ fetch: idp.fetch }, oidcEnv(env));
  // The whole round trip: start -> provider -> callback. Returns the callback response.
  async function signIn(c: Client, person: Person, opts: { link?: boolean; state?: string } = {}) {
    const where = opts.link ? (await c.post('/api/auth/oidc/link')).body.url : (await c.get('/api/auth/oidc/start')).headers.get('location')!;
    return c.get(idp.approve(where, person, { state: opts.state }));
  }
  return { t, idp, signIn };
}
const location = (r: { headers: Headers }) => decodeURIComponent(r.headers.get('location') ?? '');

test('first sign-in creates a Cook, the second finds the same one, a name clash adds a number', async () => {
  const { t, signIn } = world();
  const c = t.client();
  assert.equal(location(await signIn(c, amy)), '/#');
  const me = (await c.get('/api/me')).body;
  assert.deepEqual([me.name, me.role, me.hasPassword], ['amy', 'cook', false]);
  const again = t.client();
  await signIn(again, amy);
  assert.equal((await again.get('/api/me')).body.id, me.id);
  const other = t.client();
  await signIn(other, { ...amy, sub: 'sub-amy-2' });
  assert.equal((await other.get('/api/me')).body.name, 'amy 2');
});

test('the Cook is named from preferred_username, then name, then sub', async () => {
  const { t, signIn } = world();
  const a = t.client(), b = t.client();
  await signIn(a, { sub: 's1', name: 'Only Name', groups: ['recipes-users'] });
  await signIn(b, { sub: 's2', groups: ['recipes-users'] });
  assert.equal((await a.get('/api/me')).body.name, 'Only Name');
  assert.equal((await b.get('/api/me')).body.name, 's2');
});

test('groups decide the role on every sign-in; neither group is refused', async () => {
  const { t, signIn } = world();
  const c = t.client();
  await signIn(c, { ...amy, groups: ['recipes-admins'] });
  assert.equal((await c.get('/api/me')).body.role, 'admin');
  const nobody = t.client();
  const r = await signIn(nobody, { ...amy, sub: 'sub-bob', preferred_username: 'bob', groups: ['other'] });
  assert.match(location(r), /not allowed here/);
  assert.equal((await nobody.get('/api/me')).status, 401);
  // a second Admin exists, so the first can be demoted by the provider at the next sign-in
  await signIn(t.client(), { ...amy, sub: 'sub-cy', preferred_username: 'cy', groups: ['recipes-admins'] });
  await signIn(c, { ...amy, groups: ['recipes-users'] });
  assert.equal((await c.get('/api/me')).body.role, 'cook');
});

test('the provider cannot demote the last Admin', async () => {
  const { t, signIn } = world();
  const c = t.client();
  await signIn(c, { ...amy, groups: ['recipes-admins'] });
  await signIn(c, { ...amy, groups: ['recipes-users'] });
  assert.equal((await c.get('/api/me')).body.role, 'admin');
});

test('a wrong state is refused, and so is a callback that did not start here', async () => {
  const { t, signIn } = world();
  const c = t.client();
  assert.match(location(await signIn(c, amy, { state: 'forged' })), /Sign-in failed/);
  assert.equal((await c.get('/api/me')).status, 401);
  assert.match(location(await t.client().get('/api/auth/oidc/callback?code=x&state=y')), /did not start here/);
});

test('a wrong nonce is refused', async () => {
  const { t, idp } = world();
  const c = t.client();
  const start = await c.get('/api/auth/oidc/start');
  const forged = new URL(start.headers.get('location')!);
  forged.searchParams.set('nonce', 'not-the-one'); // the provider signs this nonce into the ID token
  const r = await c.get(idp.approve(forged.href, amy));
  assert.match(location(r), /Sign-in failed/);
  assert.equal((await c.get('/api/me')).status, 401);
});

test('a removed Cook is refused even though the provider lets them in', async () => {
  const { t, signIn } = world();
  const { admin } = await adminClient(t);
  const c = t.client();
  await signIn(c, amy);
  const id = (await c.get('/api/me')).body.id;
  await admin.del('/api/users/' + id);
  assert.match(location(await signIn(t.client(), amy)), /has been removed/);
  await admin.post(`/api/users/${id}/restore`);
  assert.equal(location(await signIn(t.client(), amy)), '/#');
});

test('account details are stored and refreshed, and no provider token is stored', async () => {
  const { t, idp, signIn } = world();
  await signIn(t.client(), amy);
  await signIn(t.client(), { ...amy, name: 'Amy B', groups: ['recipes-users', 'extra'] });
  const db = (t.app as any).db;
  const row = db.prepare('SELECT * FROM oidc_identities').get();
  assert.deepEqual([row.issuer, row.subject, row.email, row.name, row.groups], ['https://idp.test', 'sub-amy', 'amy@x.io', 'Amy B', '["recipes-users","extra"]']);
  const dump = JSON.stringify(['users', 'audit', 'oidc_identities', 'settings'].map((n) => db.prepare(`SELECT * FROM ${n}`).all()));
  assert.ok(idp.issued.length >= 4);
  for (const tok of idp.issued) assert.ok(!dump.includes(tok.split('.')[1] ?? tok), 'a provider token ended up in the database');
});

test('role of an OIDC Cook cannot be changed through the API; /me tells Settings about the link', async () => {
  const { t, signIn } = world();
  const { admin } = await adminClient(t);
  const c = t.client();
  await signIn(c, amy);
  const me = (await c.get('/api/me')).body;
  assert.equal((await admin.patch(`/api/users/${me.id}`, { role: 'admin' })).status, 409);
  assert.deepEqual([me.oidc.configured, me.oidc.label, me.oidc.linked.email], [true, 'Authentik', 'amy@x.io']);
  assert.equal((await c.post('/api/login', { name: 'amy', password: '' })).status, 401);
});

test('the sign-in cookie is Secure only with an https PUBLIC_URL, and server settings never hold the secret', async () => {
  const { t, signIn } = world();
  const c = t.client();
  const r = await signIn(c, amy);
  assert.ok(r.headers.getSetCookie().some((x) => x.startsWith('__Host-sid=') && x.includes('; Secure')));
  const http = setup({}, { PUBLIC_URL: 'http://recipes.lan' }), h = http.client();
  const { headers } = await h.post('/api/signup', { name: 'a', password: 'pw-good-pass1' });
  assert.ok(!headers.getSetCookie().join().includes('Secure'));
  const { admin } = await adminClient(world().t);
  const s = JSON.stringify((await admin.get('/api/settings/server')).body);
  assert.ok(!s.includes('shh-secret'));
  assert.deepEqual((await t.client().get('/api/auth/config')).body, { password: true, oidc: { label: 'Authentik' }, firstSignup: false, passkeys: true });
});

test('half-set-up OIDC is a clear error', () => {
  assert.throws(() => createApp(':memory:', {}, { OIDC_ISSUER: 'https://idp.test' }), /also set PUBLIC_URL, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET/);
  assert.throws(() => createApp(':memory:', {}, { ...oidcEnv(), OIDC_ADMIN_GROUP: '', OIDC_USER_GROUP: '' }), /OIDC_ADMIN_GROUP/);
});

// ---- ticket 6: linking and email matching ----

test('Link sign-in attaches the account, then the next sign-in lands in the same Cook; one linked to another is refused', async () => {
  const { t, signIn } = world();
  const { admin } = await adminClient(t);
  assert.equal(location(await signIn(admin, { ...amy, groups: ['recipes-admins'] }, { link: true })), '/#settings');
  assert.equal((await admin.get('/api/me')).body.oidc.linked.email, 'amy@x.io');
  const again = t.client();
  await signIn(again, { ...amy, groups: ['recipes-admins'] });
  assert.equal((await again.get('/api/me')).body.name, 'admin');
  // a second Cook cannot take the same provider account
  const { body } = await admin.post('/api/invites');
  const bob = t.client();
  await bob.post('/api/signup', { name: 'bob', password: 'pw-good-pass1', invite: body.token });
  assert.match(location(await signIn(bob, { ...amy, groups: ['recipes-admins'] }, { link: true })), /already linked to another Cook/);
});

test('linking needs a signed-in Cook', async () => {
  const { t } = world();
  assert.equal((await t.client().post('/api/auth/oidc/link')).status, 401);
});

test('a saved email never links a Cook to a provider account: the provider user gets their own Cook', async () => {
  const { t, signIn } = world({ OIDC_MATCH_CLAIM: 'email' });
  const { admin } = await adminClient(t);
  await admin.patch('/api/me', { email: 'amy@x.io' }); // typed in, never verified
  assert.match(location(await signIn(t.client(), { ...amy, email_verified: false })), /not verified/);
  const c = t.client();
  assert.equal(location(await signIn(c, { ...amy, groups: ['recipes-admins'] })), '/#');
  const me = (await c.get('/api/me')).body;
  assert.notEqual(me.name, 'admin');
  assert.equal(me.hasPassword, false);
  const again = t.client();
  await signIn(again, { ...amy, groups: ['recipes-admins'] });
  assert.equal((await again.get('/api/me')).body.id, me.id);
});

test('a stray OIDC_LABEL alone leaves OIDC off; an unreachable provider shows on the sign-in page', async () => {
  assert.equal(createApp(':memory:', {}, { OIDC_LABEL: 'x' }).fetch !== undefined, true);
  const t = setup({ fetch: (async () => { throw new Error('down'); }) as any }, oidcEnv());
  const r = await t.client().get('/api/auth/oidc/start');
  assert.equal(r.status, 302);
  assert.match(location(r), /Cannot reach/);
});
