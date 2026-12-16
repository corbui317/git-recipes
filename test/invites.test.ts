import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient } from './helpers.ts';

async function invited(t: any, admin: any, name: string) {
  const { body } = await admin.post('/api/invites');
  const c = t.client();
  const r = await c.post('/api/signup', { name, password: 'pw-good-pass1', invite: body.token });
  return { c, r, token: body.token };
}

test('Admin creates invite, non-admin cannot', async () => {
  const { t, admin } = await adminClient();
  const { c, r } = await invited(t, admin, 'bob');
  assert.equal(r.status, 201);
  assert.equal(r.body.role, 'cook');
  assert.equal((await c.post('/api/invites')).status, 403);
});

test('accepted invite creates a Cook who can log in', async () => {
  const { t, admin } = await adminClient();
  await invited(t, admin, 'bob');
  const again = t.client();
  assert.equal((await again.post('/api/login', { name: 'bob', password: 'pw-good-pass1' })).status, 200);
});

test('an invite cannot be used twice', async () => {
  const { t, admin } = await adminClient();
  const { token } = await invited(t, admin, 'bob');
  const r = await t.client().post('/api/signup', { name: 'eve', password: 'pw-good-pass1', invite: token });
  assert.equal(r.status, 403);
});

test('Admin removes a Cook: session and login stop working', async () => {
  const { t, admin } = await adminClient();
  const { c, r } = await invited(t, admin, 'bob');
  assert.equal((await c.get('/api/me')).status, 200);
  assert.equal((await c.del('/api/users/' + r.body.id)).status, 403);
  assert.equal((await admin.del('/api/users/' + r.body.id)).status, 200);
  assert.equal((await c.get('/api/me')).status, 401);
  assert.equal((await t.client().post('/api/login', { name: 'bob', password: 'pw-good-pass1' })).status, 401);
  const names = (await admin.get('/api/users')).body.map((u: any) => u.name);
  assert.deepEqual(names, ['admin']);
});
