import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

async function scene() {
  const { admin, t } = await adminClient();
  const ann = await cookClient(t, admin, 'ann');
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await ann.post('/api/recipes', pancakes());
  const { body: { id: fid } } = await bob.post(`/api/recipes/${id}/fork`);
  const base = (await ann.get('/api/recipes/' + id)).body.content;
  const origEdit = (content: any, note = 'orig edit') => ann.put('/api/recipes/' + id, { content, note });
  const forkEdit = (content: any, note = 'fork edit') => bob.put('/api/recipes/' + fid, { content, note });
  return { admin, ann, bob, id, fid, base, origEdit, forkEdit };
}

test('badge counts new Versions of the Original since the last Pull', async () => {
  const { bob, fid, base, origEdit } = await scene();
  assert.equal((await bob.get('/api/recipes/' + fid)).body.fork.newVersions, 0);
  await origEdit({ ...base, notes: 'a' });
  await origEdit({ ...base, notes: 'b' });
  await origEdit({ ...base, notes: 'c' });
  assert.equal((await bob.get('/api/recipes/' + fid)).body.fork.newVersions, 3);
});

test('Pull saves one new Version after picking changes and resolving Conflicts', async () => {
  const { ann, bob, id, fid, base, origEdit, forkEdit } = await scene();
  await origEdit({ ...base, notes: 'orig notes', servings: 6, prepMinutes: 1 });
  await origEdit({ ...base, notes: 'orig notes', servings: 6, prepMinutes: 1, title: 'Better Pancakes' });
  await forkEdit({ ...base, notes: 'fork notes' });
  const url = `/api/recipes/${fid}/pull`;
  const preview = (await bob.get(url)).body;
  assert.deepEqual(preview.conflicts, ['notes']);
  assert.deepEqual(preview.changes.map((c: any) => c.key).sort(), ['notes', 'prepMinutes', 'servings', 'title']);
  assert.equal((await bob.post(url, { note: 'pull' })).status, 409);
  assert.equal((await bob.post(url, { note: 'pull', choices: { notes: 'mine' } })).status, 400);
  const r = await bob.post(url, { note: 'pulled improvements', choices: { notes: 'ours', servings: 'ours' } });
  assert.equal(r.status, 200);
  const fork = (await bob.get('/api/recipes/' + fid)).body;
  assert.equal(fork.content.title, 'Better Pancakes');
  assert.equal(fork.content.prepMinutes, 1);
  assert.equal(fork.content.notes, 'fork notes');
  assert.equal(fork.content.servings, 4);
  assert.equal(fork.version.n, 3);
  assert.equal(fork.fork.newVersions, 0);
  assert.equal((await bob.get(`/api/recipes/${fid}/versions`)).body[0].note, 'pulled improvements');
  assert.equal((await bob.post(url, { note: 'again' })).status, 409);
  assert.equal((await ann.get('/api/recipes/' + id)).body.version.n, 3);
});

test('a Pull never changes the Original, and only the Fork Owner or Contributors may pull', async () => {
  const { ann, id, fid, base, origEdit } = await scene();
  await origEdit({ ...base, notes: 'x' });
  const before = (await ann.get('/api/recipes/' + id)).body;
  assert.equal((await ann.post(`/api/recipes/${fid}/pull`, { note: 'p' })).status, 403);
  assert.equal((await ann.post(`/api/recipes/${id}/pull`, { note: 'p' })).status, 409);
  assert.deepEqual((await ann.get('/api/recipes/' + id)).body, before);
});

test('after the Original is deleted the Fork works, says so, and cannot pull', async () => {
  const { ann, bob, id, fid, base, forkEdit } = await scene();
  await ann.del('/api/recipes/' + id);
  const fork = (await bob.get('/api/recipes/' + fid)).body;
  assert.equal(fork.fork.originalDeleted, true);
  assert.equal((await forkEdit({ ...base, notes: 'still mine' })).status, 200);
  assert.equal((await bob.get(`/api/recipes/${fid}/pull`)).status, 409);
  assert.equal((await bob.post(`/api/recipes/${fid}/pull`, { note: 'p' })).status, 409);
});
