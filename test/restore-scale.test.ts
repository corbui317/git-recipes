import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

test('Restore saves an older Version as a new latest Version, history kept', async () => {
  const { admin, t } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  await admin.put('/api/recipes/' + id, { content: { ...pancakes(), notes: 'bad idea' }, note: 'oops' });
  const [, first] = (await admin.get(`/api/recipes/${id}/versions`)).body;
  assert.equal((await bob.post(`/api/recipes/${id}/restore`, { versionId: first.id, note: 'x' })).status, 403);
  const r = await admin.post(`/api/recipes/${id}/restore`, { versionId: first.id, note: 'undo oops' });
  assert.equal(r.status, 200);
  const rec = (await admin.get('/api/recipes/' + id)).body;
  assert.equal(rec.version.n, 3);
  assert.equal(rec.content.notes, 'Use oat milk if needed');
  const hist = (await admin.get(`/api/recipes/${id}/versions`)).body;
  assert.deepEqual(hist.map((v: any) => v.n), [3, 2, 1]);
  const old = (await admin.get(`/api/recipes/${id}/versions/${hist[1].id}`)).body;
  assert.equal(old.content.notes, 'bad idea');
});

test('scaling 4 to 8 servings doubles numbers, leaves words, saves no Version', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const r = (await admin.get(`/api/recipes/${id}?servings=8`)).body;
  assert.equal(r.content.servings, 8);
  assert.equal(r.content.ingredients[0].qty, 400);
  assert.equal(r.content.ingredients[0].unit, 'g');
  assert.equal(r.content.ingredients[1].qty, 4);
  assert.equal(r.content.ingredients[2].text, 'a pinch');
  assert.equal(r.content.ingredients[2].qty, null);
  assert.equal((await admin.get(`/api/recipes/${id}/versions`)).body.length, 1);
  assert.equal((await admin.get(`/api/recipes/${id}`)).body.content.ingredients[0].qty, 200);
  assert.equal((await admin.get(`/api/recipes/${id}?servings=0`)).status, 400);
});
