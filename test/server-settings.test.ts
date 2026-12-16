import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, setup } from './helpers.ts';

test('the sign-in page offers first sign-up only while there are no Cooks', async () => {
  const t = setup();
  assert.equal((await t.client().get('/api/auth/config')).body.firstSignup, true);
  await adminClient(t);
  assert.equal((await t.client().get('/api/auth/config')).body.firstSignup, false);
});

test('roles can change, but never leave zero Admins', async () => {
  const { t, admin } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  assert.equal((await admin.patch('/api/users/1', { role: 'cook' })).status, 409);
  assert.equal((await admin.patch(`/api/users/${bob.id}`, { role: 'admin' })).status, 200);
  assert.equal((await admin.patch('/api/users/1', { role: 'cook' })).status, 200);
  assert.equal((await bob.get('/api/me')).body.role, 'admin');
  assert.equal((await bob.del(`/api/users/${bob.id}`)).status, 400);
  assert.equal((await bob.patch(`/api/users/${bob.id}`, { role: 'cook' })).status, 409);
  assert.equal((await bob.patch('/api/users/1', { role: 'bogus' })).status, 400);
});

test('the last Admin cannot be removed; a removed Cook can be restored and sign in again', async () => {
  const { t, admin } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  await admin.patch(`/api/users/${bob.id}`, { role: 'admin' });
  assert.equal((await admin.del(`/api/users/${bob.id}`)).status, 200);
  assert.equal((await bob.get('/api/me')).status, 401);
  assert.equal((await t.client().post('/api/login', { name: 'bob', password: 'pw-good-pass1' })).status, 401);
  assert.ok((await admin.get('/api/users?removed=1')).body.some((u: any) => u.id === bob.id && u.removed === 1));
  assert.ok(!(await admin.get('/api/users')).body.some((u: any) => u.id === bob.id));
  assert.equal((await admin.post(`/api/users/${bob.id}/restore`)).status, 200);
  assert.equal((await t.client().post('/api/login', { name: 'bob', password: 'pw-good-pass1' })).status, 200);
});

test('with password sign-in off a Cook is refused and an Admin still gets in; config needs no sign-in', async () => {
  const { t, admin } = await adminClient();
  await cookClient(t, admin, 'bob');
  assert.deepEqual((await t.client().get('/api/auth/config')).body, { password: true, oidc: null, firstSignup: false, passkeys: false });
  assert.equal((await admin.patch('/api/settings/server', { passwordLogin: false })).status, 200);
  assert.equal((await t.client().get('/api/auth/config')).body.password, false);
  assert.equal((await t.client().post('/api/login', { name: 'bob', password: 'pw-good-pass1' })).status, 403);
  // same answer for a wrong password and an unknown name, so the switch does not reveal who exists
  assert.equal((await t.client().post('/api/login', { name: 'bob', password: 'wrong' })).status, 401);
  assert.equal((await t.client().post('/api/login', { name: 'nobody', password: 'pw-good-pass1' })).status, 401);
  assert.equal((await t.client().post('/api/login', { name: 'admin', password: 'pw-good-pass1' })).status, 200);
  assert.equal((await admin.get('/api/settings/server')).body.passwordLogin, false);
});

test('non-Admins get 403 on every Server endpoint', async () => {
  const { t, admin } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  for (const [m, p, b] of [['get', '/api/settings/server'], ['patch', '/api/settings/server', { passwordLogin: true }], ['patch', '/api/users/1', { role: 'cook' }], ['post', '/api/users/1/restore'], ['del', '/api/users/1'], ['post', '/api/invites'], ['post', '/api/categories', { name: 'x' }]] as any)
    assert.equal((await (bob as any)[m](p, b)).status, 403, `${m} ${p}`);
});
