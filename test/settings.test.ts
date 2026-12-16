import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.ts';
import { MIGRATIONS } from '../src/db.ts';
import { adminClient, cookClient } from './helpers.ts';

test('me shows theme, email, role and password; theme follows the Cook to another browser', async () => {
  const { t, admin } = await adminClient();
  const me = (await admin.get('/api/me')).body;
  assert.deepEqual([me.theme, me.email, me.role, me.hasPassword], ['system', null, 'admin', true]);
  assert.equal((await admin.patch('/api/me', { theme: 'dark' })).body.theme, 'dark');
  assert.equal((await admin.patch('/api/me', { theme: 'blue' })).status, 400);
  const other = t.client();
  await other.post('/api/login', { name: 'admin', password: 'pw-good-pass1' });
  assert.equal((await other.get('/api/me')).body.theme, 'dark');
});

test('name and email are unique, email can be cleared', async () => {
  const { t, admin } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  assert.equal((await bob.patch('/api/me', { name: 'admin' })).status, 409);
  assert.equal((await bob.patch('/api/me', { name: 'robert' })).body.name, 'robert');
  assert.equal((await admin.patch('/api/me', { email: 'A@x.io' })).body.email, 'a@x.io');
  assert.equal((await bob.patch('/api/me', { email: 'a@x.io' })).status, 409);
  assert.equal((await admin.patch('/api/me', { email: '' })).body.email, null);
  assert.equal((await bob.patch('/api/me', { email: 'a@x.io' })).status, 200);
});

test('password change needs the current password', async () => {
  const { t, admin } = await adminClient();
  assert.equal((await admin.post('/api/me/password', { current: 'nope', next: 'new-password-1' })).status, 403);
  assert.equal((await admin.post('/api/me/password', { current: 'pw-good-pass1', next: 'new-password-1' })).status, 200);
  const c = t.client();
  assert.equal((await c.post('/api/login', { name: 'admin', password: 'pw-good-pass1' })).status, 401);
  assert.equal((await c.post('/api/login', { name: 'admin', password: 'new-password-1' })).status, 200);
});

test('a database at the previous step upgrades in place and keeps its Cooks', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'gr-')), 'old.db');
  const old = new DatabaseSync(path);
  old.exec(MIGRATIONS[0]);
  old.exec('PRAGMA user_version = 1');
  old.prepare("INSERT INTO users (name, password, role, removed) VALUES ('amy', 'x:y', 'admin', 0), ('gone', 'p:q', 'cook', 1)").run();
  old.prepare("INSERT INTO recipes (owner_id) VALUES (1)").run();
  old.close();
  const db = createApp(path).db;
  assert.deepEqual(db.prepare('SELECT id, name, password, role, removed, theme, email FROM users ORDER BY id').all().map((r) => ({ ...r })), [
    { id: 1, name: 'amy', password: 'x:y', role: 'admin', removed: 0, theme: 'system', email: null },
    { id: 2, name: 'gone', password: 'p:q', role: 'cook', removed: 1, theme: 'system', email: null }]);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM recipes').get() as any).n, 1);
});
