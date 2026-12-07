import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

async function scene() {
  const { admin, t } = await adminClient();
  const ann = await cookClient(t, admin, 'ann');
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await ann.post('/api/recipes', pancakes());
  return { admin, ann, bob, id, t };
}

test('Owner adds a Contributor who can then save and Restore Versions', async () => {
  const { ann, bob, id } = await scene();
  assert.equal((await ann.put(`/api/recipes/${id}/contributors/${bob.id}`)).status, 200);
  const r = await bob.put('/api/recipes/' + id, { content: { ...pancakes(), notes: 'bob was here' }, note: 'bob edit' });
  assert.equal(r.status, 200);
  const [, v1] = (await bob.get(`/api/recipes/${id}/versions`)).body;
  assert.equal((await bob.post(`/api/recipes/${id}/restore`, { versionId: v1.id, note: 'back' })).status, 200);
});

test('Owner removes a Contributor', async () => {
  const { ann, bob, id } = await scene();
  await ann.put(`/api/recipes/${id}/contributors/${bob.id}`);
  await ann.del(`/api/recipes/${id}/contributors/${bob.id}`);
  assert.equal((await bob.put('/api/recipes/' + id, { content: pancakes(), note: 'x' })).status, 403);
});

test('a Contributor cannot delete the Recipe or grant permissions', async () => {
  const { ann, bob, id } = await scene();
  await ann.put(`/api/recipes/${id}/contributors/${bob.id}`);
  assert.equal((await bob.del('/api/recipes/' + id)).status, 403);
  assert.equal((await bob.put(`/api/recipes/${id}/contributors/${bob.id}`)).status, 403);
  assert.equal((await bob.del(`/api/recipes/${id}/contributors/${bob.id}`)).status, 403);
});

test('Owner can delete the Recipe', async () => {
  const { ann, bob, id } = await scene();
  assert.equal((await bob.del('/api/recipes/' + id)).status, 403);
  assert.equal((await ann.del('/api/recipes/' + id)).status, 200);
  assert.equal((await ann.get('/api/recipes/' + id)).status, 404);
  assert.deepEqual((await ann.get('/api/recipes')).body, []);
});

test('Admin edits any Recipe under their own name, and can delete it', async () => {
  const { admin, ann, id } = await scene();
  const r = await admin.put('/api/recipes/' + id, { content: { ...pancakes(), notes: 'admin fix' }, note: 'tidy' });
  assert.equal(r.status, 200);
  const hist = (await ann.get(`/api/recipes/${id}/versions`)).body;
  assert.equal(hist[0].authorName, 'admin');
  assert.equal(hist[0].note, 'tidy');
  assert.equal((await ann.get('/api/recipes/' + id)).body.ownerName, 'ann');
  assert.equal((await admin.del('/api/recipes/' + id)).status, 200);
});
