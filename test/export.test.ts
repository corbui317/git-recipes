import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

test('export is one JSON file with every Version, notes, authors, dates and labels', async () => {
  const { admin, t } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id: cat } } = await admin.post('/api/categories', { name: 'Breakfast' });
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  await admin.put(`/api/recipes/${id}/labels`, { categoryId: cat, tags: ['quick'] });
  await admin.put('/api/recipes/' + id, { content: { ...pancakes(), notes: 'v2' }, note: 'second' });
  const { body: { id: bid } } = await admin.post(`/api/recipes/${id}/branches`, { name: 'oat' });
  await admin.put('/api/recipes/' + id, { branch: bid, content: { ...pancakes(), notes: 'oat' }, note: 'oat test' });
  await admin.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'merged oat' });
  const r = await bob.get(`/api/recipes/${id}/export`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition')!, /attachment; filename=".*\.json"/);
  assert.equal(r.headers.get('content-type'), 'application/json');
  assert.equal(r.body.title, 'Pancakes');
  assert.equal(r.body.category, 'Breakfast');
  assert.deepEqual(r.body.tags, ['quick']);
  assert.deepEqual(r.body.versions.map((v: any) => v.note), ['First version', 'second', 'Branch started', 'oat test', 'merged oat']);
  assert.deepEqual(r.body.versions.map((v: any) => v.branch), [null, null, 'oat', 'oat', null]);
  assert.equal(r.body.versions[1].author, 'admin');
  assert.ok(r.body.versions[1].createdAt);
  assert.equal(r.body.versions[1].content.notes, 'v2');
});
