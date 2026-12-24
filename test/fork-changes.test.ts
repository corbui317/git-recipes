import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

async function scene() {
  const { admin, t } = await adminClient();
  const ann = await cookClient(t, admin, 'ann');
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await ann.post('/api/recipes', pancakes());
  const get = async (c = ann, q = '') => (await c.get(`/api/recipes/${id}${q}`)).body;
  const first = await get();
  const edit = (notes: string, branch?: number) => ann.put('/api/recipes/' + id, { content: { ...first.content, notes }, note: notes, branch });
  return { ann, bob, id, get, first, edit, v1: first.version.id as number, changed: { ...first.content, title: 'Mine' } };
}
const notes = async (c: any, id: number, q = '') => (await c.get(`/api/recipes/${id}/versions${q}`)).body.map((v: any) => v.note);
const count = async (c: any) => (await c.get('/api/recipes')).body.length;

test('a Fork can copy an older Version and save changes on it, untouched copy first', async () => {
  const { bob, id, edit, v1, changed } = await scene();
  await edit('newer');
  const r = await bob.post(`/api/recipes/${id}/fork`, { versionId: v1, content: changed, note: 'less sugar' });
  assert.equal(r.status, 201);
  assert.deepEqual(await notes(bob, r.body.id), ['less sugar', 'Forked from version 1']);
  const fork = (await bob.get('/api/recipes/' + r.body.id)).body;
  assert.equal(fork.version.id, r.body.versionId);
  assert.equal(fork.content.title, 'Mine');
  assert.equal(fork.fork.newVersions, 1); // the newer Version is still offered
});

test('a refused Fork or Branch leaves nothing behind', async () => {
  const { ann, bob, id, get, v1, changed } = await scene();
  const before = await count(ann);
  for (const body of [
    { versionId: v1, content: { ...changed, servings: 0 }, note: 'x' },
    { versionId: v1, content: changed, note: '' },
    { versionId: v1, content: changed },
    { content: changed, note: 'x' },
  ]) {
    assert.equal((await bob.post(`/api/recipes/${id}/fork`, body)).status, 400, JSON.stringify(body));
    assert.equal((await ann.post(`/api/recipes/${id}/branches`, { name: 'b', ...body })).status, 400, JSON.stringify(body));
  }
  assert.equal(await count(ann), before);
  assert.deepEqual((await get()).branches, []);
});

test('a Branch from an older Main line Version saves both Versions and merges', async () => {
  const { ann, id, get, edit, v1, first } = await scene();
  await edit('main moved on');
  const r = await ann.post(`/api/recipes/${id}/branches`, { name: 'b', versionId: v1, content: { ...first.content, title: 'Mine' }, note: 'mine' });
  assert.equal(r.status, 201);
  assert.deepEqual(await notes(ann, id, `?branch=${r.body.id}`), ['mine', 'Branch started']);
  assert.equal((await get(ann, `?branch=${r.body.id}`)).version.id, r.body.versionId);
  assert.equal((await ann.post(`/api/recipes/${id}/branches/${r.body.id}/merge`, { note: 'merge' })).status, 200);
  const main = await get();
  assert.deepEqual([main.content.title, main.content.notes], ['Mine', 'main moved on']);
});

test('a Branch needs a Main line Version of its own Recipe', async () => {
  const { ann, id, v1 } = await scene();
  const b = (await ann.post(`/api/recipes/${id}/branches`, { name: 'b' })).body;
  const onBranch = (await ann.get(`/api/recipes/${id}?branch=${b.id}`)).body.version.id;
  assert.equal((await ann.post(`/api/recipes/${id}/branches`, { name: 'c', versionId: onBranch })).status, 400);
  const other = (await ann.post('/api/recipes', pancakes())).body.id;
  assert.equal((await ann.post(`/api/recipes/${other}/branches`, { name: 'c', versionId: v1 })).status, 404);
  assert.equal((await ann.post(`/api/recipes/${other}/fork`, { versionId: v1 })).status, 404);
});

test("a Fork of a Branch's Version pulls only what changed since, also after that Branch is merged", async () => {
  const { ann, bob, id, first, edit } = await scene();
  const b = (await ann.post(`/api/recipes/${id}/branches`, { name: 'oat' })).body;
  await edit('oat milk', b.id);
  const onBranch = (await ann.get(`/api/recipes/${id}?branch=${b.id}`)).body.version.id;
  const fid = (await bob.post(`/api/recipes/${id}/fork`, { versionId: onBranch })).body.id;
  assert.deepEqual(await notes(bob, fid), ['Forked from version 2 of branch oat']);
  assert.equal((await bob.get(`/api/recipes/${fid}/pull`)).status, 409); // nothing new on the Main line
  await ann.put('/api/recipes/' + id, { content: { ...first.content, title: 'Better' }, note: 'title' });
  assert.equal((await ann.post(`/api/recipes/${id}/branches/${b.id}/merge`, { note: 'merge' })).status, 200);
  const preview = (await bob.get(`/api/recipes/${fid}/pull`)).body;
  assert.deepEqual([preview.changes.map((c: any) => c.key), preview.conflicts], [['title'], []]);
});

test("a Cook who can't edit may Fork with changes but not start a Branch", async () => {
  const { bob, id, v1, changed } = await scene();
  const body = { name: 'mine', versionId: v1, content: changed, note: 'x' };
  assert.equal((await bob.post(`/api/recipes/${id}/branches`, body)).status, 403);
  assert.equal((await bob.post(`/api/recipes/${id}/fork`, body)).status, 201);
});

test('calls without the new fields answer as before', async () => {
  const { ann, id } = await scene();
  assert.deepEqual(Object.keys((await ann.post(`/api/recipes/${id}/fork`)).body), ['id']);
  assert.deepEqual(Object.keys((await ann.post(`/api/recipes/${id}/branches`, { name: 'b' })).body), ['id']);
});
