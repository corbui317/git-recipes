import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

async function scene() {
  const { admin, t } = await adminClient();
  const ann = await cookClient(t, admin, 'ann');
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await ann.post('/api/recipes', pancakes());
  const br = await ann.post(`/api/recipes/${id}/branches`, { name: 'oat milk' });
  return { admin, ann, bob, id, branchId: br.body.id as number, br };
}

test('start a Branch; saving on it leaves the Main line unchanged', async () => {
  const { ann, id, branchId, br } = await scene();
  assert.equal(br.status, 201);
  const r = await ann.put('/api/recipes/' + id, { branch: branchId, content: { ...pancakes(), notes: 'oat milk test' }, note: 'try oat' });
  assert.equal(r.status, 200);
  const main = (await ann.get('/api/recipes/' + id)).body;
  assert.equal(main.content.notes, 'Use oat milk if needed');
  assert.equal(main.version.n, 1);
  const onBranch = (await ann.get(`/api/recipes/${id}?branch=${branchId}`)).body;
  assert.equal(onBranch.content.notes, 'oat milk test');
  const hist = (await ann.get(`/api/recipes/${id}/versions?branch=${branchId}`)).body;
  assert.deepEqual(hist.map((v: any) => v.note), ['try oat', 'Branch started']);
  assert.equal((await ann.get(`/api/recipes/${id}/versions`)).body.length, 1);
});

test('any Cook can view a Branch, default view is the Main line', async () => {
  const { bob, id, branchId } = await scene();
  const rec = (await bob.get('/api/recipes/' + id)).body;
  assert.equal(rec.branch, null);
  assert.deepEqual(rec.branches.map((b: any) => b.name), ['oat milk']);
  assert.equal((await bob.get(`/api/recipes/${id}?branch=${branchId}`)).status, 200);
});

test('throwing away a Branch deletes it and its Versions for good', async () => {
  const { ann, id, branchId } = await scene();
  await ann.put('/api/recipes/' + id, { branch: branchId, content: pancakes(), note: 'n' });
  assert.equal((await ann.del(`/api/recipes/${id}/branches/${branchId}`)).status, 200);
  assert.equal((await ann.get(`/api/recipes/${id}?branch=${branchId}`)).status, 404);
  assert.equal((await ann.get(`/api/recipes/${id}/versions?branch=${branchId}`)).status, 404);
  assert.deepEqual((await ann.get('/api/recipes/' + id)).body.branches, []);
});

test('Cooks without permission cannot create, save on or throw away Branches', async () => {
  const { bob, id, branchId } = await scene();
  assert.equal((await bob.post(`/api/recipes/${id}/branches`, { name: 'mine' })).status, 403);
  assert.equal((await bob.put('/api/recipes/' + id, { branch: branchId, content: pancakes(), note: 'n' })).status, 403);
  assert.equal((await bob.del(`/api/recipes/${id}/branches/${branchId}`)).status, 403);
});
