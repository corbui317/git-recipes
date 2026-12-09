import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.ts';
import { adminClient, pancakes, jpeg } from './helpers.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'gr-')), 'test.db');
const version = (db: DatabaseSync) => (db.prepare('PRAGMA user_version').get() as any).user_version;

test('a fresh database ends at the latest step and a second start runs nothing', () => {
  const path = tmpDb();
  const first = version(createApp(path).db);
  assert.ok(first >= 1);
  const again = createApp(path).db;
  assert.equal(version(again), first);
  assert.equal(again.prepare('PRAGMA foreign_keys').get()!.foreign_keys, 1);
});

test('a database made before migrations is refused', () => {
  const path = tmpDb();
  new DatabaseSync(path).exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
  assert.throws(() => createApp(path), /move the old data folder aside/);
});

test('deleting a Recipe leaves nothing of it behind and its Forks show the Original as deleted', async () => {
  const { t, admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const { body: { id: branch } } = await admin.post(`/api/recipes/${id}/branches`, { name: 'x' });
  await admin.put(`/api/recipes/${id}/favourite`);
  await admin.put(`/api/recipes/${id}/labels`, { tags: ['a'] });
  await admin.post(`/api/recipes/${id}/cooklog`, { note: 'good' });
  await admin.post('/api/shopping/recipes', { recipeId: id, servings: 4, branchId: branch });
  await admin.putImage(`/api/recipes/${id}/cover`, jpeg());
  const { body: { id: fork } } = await admin.post(`/api/recipes/${id}/fork`);
  assert.equal((await admin.del('/api/recipes/' + id)).status, 200);
  const db = (t.app as any).db as DatabaseSync;
  for (const [table, col] of [['versions', 'recipe_id'], ['branches', 'recipe_id'], ['contributors', 'recipe_id'], ['tags', 'recipe_id'], ['favourites', 'recipe_id'], ['cook_log', 'recipe_id'], ['shop_adds', 'recipe_id']])
    assert.equal((db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${col} = ?`).get(id) as any).n, 0, table);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM shop_lines').get() as any).n, 0);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM shop_contribs').get() as any).n, 0);
  assert.equal((await admin.get('/api/recipes/' + fork)).body.fork.originalDeleted, true);
});

test('dropping a Branch that was on the Shopping list and in the Cook log leaves both viewable', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const { body: { id: branch } } = await admin.post(`/api/recipes/${id}/branches`, { name: 'x' });
  const v = (await admin.get(`/api/recipes/${id}/versions?branch=${branch}`)).body[0].id;
  await admin.post(`/api/recipes/${id}/cooklog`, { note: 'try', versionId: v });
  await admin.post('/api/shopping/recipes', { recipeId: id, servings: 4, branchId: branch });
  assert.equal((await admin.del(`/api/recipes/${id}/branches/${branch}`)).status, 200);
  const shop = await admin.get('/api/shopping');
  assert.equal(shop.status, 200);
  assert.deepEqual([shop.body.recipes, shop.body.lines], [[], []]);
  assert.deepEqual((await admin.get(`/api/recipes/${id}/cooklog`)).body, []);
});

test('adding a Recipe to the Shopping list with an empty branchId is refused', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const r = await admin.post('/api/shopping/recipes', { recipeId: id, servings: 4, branchId: '' });
  assert.equal(r.status, 404);
});
