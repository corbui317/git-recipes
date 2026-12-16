import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

test('forking creates a Recipe owned by the forker, linked to its Original and Version', async () => {
  const { admin, t } = await adminClient();
  const ann = await cookClient(t, admin, 'ann');
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await ann.post('/api/recipes', pancakes());
  await ann.put('/api/recipes/' + id, { content: { ...pancakes(), notes: 'v2' }, note: 'second' });
  const f = await bob.post(`/api/recipes/${id}/fork`);
  assert.equal(f.status, 201);
  const fork = (await bob.get('/api/recipes/' + f.body.id)).body;
  assert.equal(fork.ownerName, 'bob');
  assert.equal(fork.version.n, 1);
  assert.equal(fork.content.notes, 'v2');
  assert.equal(fork.canEdit, true);
  assert.deepEqual(
    [fork.fork.originalId, fork.fork.originalTitle, fork.fork.versionN],
    [id, 'Pancakes', 2],
  );
  const orig = (await bob.get('/api/recipes/' + id)).body;
  assert.equal(orig.fork, null);
  assert.equal(fork.content.ingredients[0].id, orig.content.ingredients[0].id);
});

test('changes to the Fork do not affect the Original', async () => {
  const { admin, t } = await adminClient();
  const ann = await cookClient(t, admin, 'ann');
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await ann.post('/api/recipes', pancakes());
  const { body: { id: fid } } = await bob.post(`/api/recipes/${id}/fork`);
  await bob.put('/api/recipes/' + fid, { content: { ...pancakes(), title: 'Bob pancakes' }, note: 'mine' });
  const orig = (await ann.get('/api/recipes/' + id)).body;
  assert.equal(orig.content.title, 'Pancakes');
  assert.equal(orig.version.n, 1);
  assert.equal((await ann.put('/api/recipes/' + fid, { content: pancakes(), note: 'x' })).status, 403);
});

test('an empty JSON body works, as the browser sends Fork and Log out', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  assert.equal((await admin.req('POST', `/api/recipes/${id}/fork`, {})).status, 201);
});
