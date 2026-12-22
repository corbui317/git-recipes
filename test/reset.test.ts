import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { adminClient, cookClient, setup } from './helpers.ts';
import { runOwner } from '../src/owner.ts';

const tok = (r: any) => r.body.token as string;
async function fixture() {
  const { t, admin } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  return { t, admin, bob };
}

test('a link works once and signs in, other sessions die', async () => {
  const { t, admin, bob } = await fixture();
  const token = tok(await admin.post(`/api/users/${bob.id}/reset`));
  assert.equal((await t.client().get(`/api/reset/${token}`)).body.name, 'bob');
  const fresh = t.client();
  const r = await fresh.post(`/api/reset/${token}`, { password: 'new-password-1' });
  assert.equal(r.body.signedIn, true);
  assert.equal((await fresh.get('/api/me')).status, 200);
  assert.equal((await bob.get('/api/me')).status, 401);
  assert.equal((await t.client().post('/api/login', { name: 'bob', password: 'new-password-1' })).status, 200);
  assert.equal((await t.client().post(`/api/reset/${token}`, { password: 'x-password-12' })).status, 404);
});

test('a reset lifts the account pause left by wrong tries', async () => {
  const { t, admin, bob } = await fixture();
  for (let i = 0; i < 6; i++) await t.client().post('/api/login', { name: 'bob', password: 'wrong-pass-xx' });
  assert.equal((await t.client().post('/api/login', { name: 'bob', password: 'wrong-pass-xx' })).status, 429);
  const token = tok(await admin.post(`/api/users/${bob.id}/reset`));
  await t.client().post(`/api/reset/${token}`, { password: 'new-password-1' });
  assert.equal((await t.client().post('/api/login', { name: 'bob', password: 'new-password-1' })).status, 200);
});

test('expired link, empty password and a new link cancelling the old one', async () => {
  const { t, admin, bob } = await fixture();
  const a = tok(await admin.post(`/api/users/${bob.id}/reset`));
  const b = tok(await admin.post(`/api/users/${bob.id}/reset`));
  assert.equal((await t.client().get(`/api/reset/${a}`)).status, 404);
  assert.equal((await t.client().post(`/api/reset/${b}`, { password: '' })).status, 400);
  t.app.db.prepare('UPDATE reset_tokens SET expires_at = ?').run(Date.now() - 1);
  assert.equal((await t.client().post(`/api/reset/${b}`, { password: 'x-password-12' })).status, 404);
});

test('only the hash is stored', async () => {
  const { t, admin, bob } = await fixture();
  const token = tok(await admin.post(`/api/users/${bob.id}/reset`));
  const row = t.app.db.prepare('SELECT token_hash h FROM reset_tokens').get() as any;
  assert.equal(row.h, createHash('sha256').update(token).digest('hex'));
});

test('removed Cook refused, unknown 404, own id 400, Cooks 403', async () => {
  const { t, admin, bob } = await fixture();
  const adminId = (await admin.get('/api/me')).body.id;
  assert.equal((await admin.post(`/api/users/${adminId}/reset`)).status, 400);
  assert.equal((await admin.post('/api/users/999/reset')).status, 404);
  assert.equal((await bob.post(`/api/users/${adminId}/reset`)).status, 403);
  const token = tok(await admin.post(`/api/users/${bob.id}/reset`));
  await admin.del(`/api/users/${bob.id}`);
  assert.equal((await admin.post(`/api/users/${bob.id}/reset`)).status, 409);
  assert.equal((await t.client().get(`/api/reset/${token}`)).status, 404);
});

test('password sign-in off: Cook not signed in, Admin is; OIDC-only Cook gets a password', async () => {
  const { t, admin, bob } = await fixture();
  await admin.patch('/api/settings/server', { passwordLogin: false });
  const r = await t.client().post(`/api/reset/${tok(await admin.post(`/api/users/${bob.id}/reset`))}`, { password: 'new-password-1' });
  assert.deepEqual(r.body, { signedIn: false });
  // a second Admin can reset the first
  await admin.patch(`/api/users/${bob.id}`, { role: 'admin' });
  await bob.post('/api/login', { name: 'bob', password: 'new-password-1' }); // the reset ended bob's old session
  const adminId = (await admin.get('/api/me')).body.id;
  const c = t.client();
  const r2 = await c.post(`/api/reset/${tok(await bob.post(`/api/users/${adminId}/reset`))}`, { password: 'n2-password-12' });
  assert.equal(r2.body.signedIn, true);
  // OIDC-only: no password, keeps identity
  const id = Number(t.app.db.prepare("INSERT INTO users (name, role) VALUES ('oi', 'cook')").run().lastInsertRowid);
  t.app.db.prepare("INSERT INTO oidc_identities VALUES (?, 'i', 's', 'm', NULL, NULL, '[]', 'now')").run(id);
  await t.client().post(`/api/reset/${tok(await bob.post(`/api/users/${id}/reset`))}`, { password: 'pw-good-pass1' });
  assert.ok((t.app.db.prepare('SELECT password FROM users WHERE id = ?').get(id) as any).password);
  assert.ok(t.app.db.prepare('SELECT 1 FROM oidc_identities WHERE user_id = ?').get(id));
});

test('owner CLI', async () => {
  const { t, bob } = await fixture();
  const db = t.app.db;
  const list = runOwner(db, ['list'], {});
  assert.match(list.out, /2\tbob\tcook\tno\tpassword/);
  assert.match(runOwner(db, ['reset', 'bob'], { PUBLIC_URL: 'https://x.test/' }).out, /^https:\/\/x\.test\/#reset=[0-9a-f]{64}$/);
  assert.match(runOwner(db, ['reset', 'Bob'], {}).out, /^\/#reset=[0-9a-f]{64}\nPUBLIC_URL is not set/);
  assert.equal(runOwner(db, ['reset', 'nobody'], {}).code, 1);
  assert.equal(runOwner(db, ['reset'], {}).code, 1);
  assert.equal(runOwner(db, ['reset', 'bob', 'pw123'], {}).code, 1); // no password argument
  assert.equal(runOwner(db, ['frobnicate'], {}).code, 1);
  db.prepare('UPDATE users SET removed = 1 WHERE id = ?').run(bob.id);
  assert.equal(runOwner(db, ['reset', 'bob'], {}).code, 1);
  assert.equal(runOwner(db, ['restore', 'BOB'], {}).code, 0);
  assert.equal(runOwner(db, ['make-admin', 'bob'], {}).code, 0);
  assert.equal((db.prepare("SELECT role FROM users WHERE name = 'bob'").get() as any).role, 'admin');
  db.prepare("INSERT INTO oidc_identities VALUES (?, 'i', 's', 'm', NULL, NULL, '[]', 'now')").run(bob.id);
  assert.match(runOwner(db, ['make-admin', 'bob'], {}).out, /warning/);
});

test('removing a Cook cancels their link; a restore does not revive it', async () => {
  const { t, admin, bob } = await fixture();
  const token = tok(await admin.post(`/api/users/${bob.id}/reset`));
  await admin.del(`/api/users/${bob.id}`);
  await admin.post(`/api/users/${bob.id}/restore`);
  assert.equal((await t.client().get(`/api/reset/${token}`)).status, 404);
});
