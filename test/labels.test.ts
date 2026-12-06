import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

test('Admin adds, renames and removes Categories; others cannot', async () => {
  const { admin, t } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  assert.equal((await bob.post('/api/categories', { name: 'Dinner' })).status, 403);
  const { body: { id } } = await admin.post('/api/categories', { name: 'Dinner' });
  await admin.post('/api/categories', { name: 'Dessert' });
  assert.equal((await admin.post('/api/categories', { name: 'Dinner' })).status, 409);
  assert.equal((await admin.patch('/api/categories/' + id, { name: 'Supper' })).status, 200);
  assert.deepEqual((await bob.get('/api/categories')).body.map((c: any) => c.name), ['Supper', 'Dessert']);
  assert.equal((await bob.patch('/api/categories/' + id, { name: 'x' })).status, 403);
  assert.equal((await bob.del('/api/categories/' + id)).status, 403);
  assert.equal((await admin.del('/api/categories/' + id)).status, 200);
  assert.deepEqual((await bob.get('/api/categories')).body.map((c: any) => c.name), ['Dessert']);
});

test('permitted Cooks set Category and Tags, others cannot; no Version is created', async () => {
  const { admin, t } = await adminClient();
  const ann = await cookClient(t, admin, 'ann');
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id: cat } } = await admin.post('/api/categories', { name: 'Breakfast' });
  const { body: { id } } = await ann.post('/api/recipes', pancakes());
  assert.equal((await bob.put(`/api/recipes/${id}/labels`, { categoryId: cat })).status, 403);
  assert.equal((await ann.put(`/api/recipes/${id}/labels`, { categoryId: cat, tags: ['quick', 'vegetarian'] })).status, 200);
  let rec = (await bob.get('/api/recipes/' + id)).body;
  assert.equal(rec.category.name, 'Breakfast');
  assert.deepEqual(rec.tags, ['quick', 'vegetarian']);
  await admin.put(`/api/recipes/${id}/labels`, { tags: ['quick'] });
  rec = (await bob.get('/api/recipes/' + id)).body;
  assert.deepEqual(rec.tags, ['quick']);
  assert.equal(rec.category.name, 'Breakfast');
  assert.equal(rec.version.n, 1);
  assert.equal((await ann.put(`/api/recipes/${id}/labels`, { categoryId: 999 })).status, 404);
  await admin.del('/api/categories/' + cat);
  assert.equal((await bob.get('/api/recipes/' + id)).body.category, null);
});

test('a Fork copies Category and Tags once; Pull does not change them', async () => {
  const { admin, t } = await adminClient();
  const ann = await cookClient(t, admin, 'ann');
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id: cat } } = await admin.post('/api/categories', { name: 'Breakfast' });
  const { body: { id } } = await ann.post('/api/recipes', pancakes());
  await ann.put(`/api/recipes/${id}/labels`, { categoryId: cat, tags: ['quick'] });
  const { body: { id: fid } } = await bob.post(`/api/recipes/${id}/fork`);
  let fork = (await bob.get('/api/recipes/' + fid)).body;
  assert.equal(fork.category.name, 'Breakfast');
  assert.deepEqual(fork.tags, ['quick']);
  await ann.put(`/api/recipes/${id}/labels`, { tags: ['changed'] });
  await ann.put('/api/recipes/' + id, { content: { ...pancakes(), notes: 'n' }, note: 'n' });
  await bob.post(`/api/recipes/${fid}/pull`, { note: 'p' });
  fork = (await bob.get('/api/recipes/' + fid)).body;
  assert.deepEqual(fork.tags, ['quick']);
});
