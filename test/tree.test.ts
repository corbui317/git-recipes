import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

async function scene() {
  const { admin, t } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const base = (await admin.get('/api/recipes/' + id)).body.content;
  const edit = (content: any, note: string, branch?: number) => admin.put('/api/recipes/' + id, { content, note, branch });
  return { admin, t, id, base, edit };
}

test('the tree lists merged and open Branches, not thrown-away ones, and a merge has two parents', async () => {
  const { admin, id, base, edit } = await scene();
  const mk = async (name: string) => (await admin.post(`/api/recipes/${id}/branches`, { name })).body.id as number;
  const merged = await mk('merged'), open = await mk('open'), gone = await mk('gone');
  await edit({ ...base, notes: 'm' }, 'on merged', merged);
  await edit({ ...base, notes: 'o' }, 'on open', open);
  await admin.post(`/api/recipes/${id}/branches/${merged}/merge`, { note: 'merge it' });
  await admin.del(`/api/recipes/${id}/branches/${gone}`);
  const { status, body } = await admin.get(`/api/recipes/${id}/tree`);
  assert.equal(status, 200);
  assert.deepEqual(body.lines, [{ id: null, name: 'Main line', merged: false }, { id: merged, name: 'merged', merged: true }, { id: open, name: 'open', merged: false }]);
  assert.equal(body.next, null);
  assert.deepEqual(body.pulls, []);
  assert.equal(body.versions.every((v: any) => !('content' in v)), true);
  assert.deepEqual(body.versions.map((v: any) => v.id), [...body.versions.map((v: any) => v.id)].sort((a, b) => b - a));
  const m = body.versions.find((v: any) => v.note === 'merge it');
  assert.equal(m.line, null);
  assert.equal(m.parents.length, 2);
  assert.equal(body.versions.some((v: any) => v.line === gone), false);
});

test('paging returns every Version once', async () => {
  const { admin, id, base, edit } = await scene();
  for (let i = 0; i < 6; i++) await edit({ ...base, notes: 'n' + i }, 'e' + i);
  const seen: number[] = [];
  let before = '';
  for (;;) {
    const { body } = await admin.get(`/api/recipes/${id}/tree?limit=4${before}`);
    seen.push(...body.versions.map((v: any) => v.id));
    if (body.next === null) break;
    before = '&before=' + body.next;
  }
  assert.equal(seen.length, 7);
  assert.equal(new Set(seen).size, 7);
  assert.equal((await admin.get(`/api/recipes/${id}/tree?limit=999`)).body.versions.length, 7);
  assert.equal((await admin.get(`/api/recipes/${id}/tree?before=abc`)).status, 400);
});

test("a Fork's Pull is listed in pulls", async () => {
  const { admin, t, id, base, edit } = await scene();
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id: fid } } = await bob.post(`/api/recipes/${id}/fork`);
  await edit({ ...base, notes: 'upstream' }, 'orig edit');
  assert.equal((await bob.post(`/api/recipes/${fid}/pull`, { note: 'pulled' })).status, 200);
  const { body } = await bob.get(`/api/recipes/${fid}/tree`);
  const pull = body.versions.find((v: any) => v.note === 'pulled');
  assert.deepEqual(body.pulls, [pull.id]);
});

test('same errors as /versions, and a recipes:see token can read it', async () => {
  const { admin, id } = await scene();
  assert.equal((await admin.get('/api/recipes/9999/tree')).status, (await admin.get('/api/recipes/9999/versions')).status);
  const made = await admin.post('/api/tokens', { name: 's', scopes: { recipes: 'see' } });
  const res = await admin.app.fetch(new Request(`http://test/api/token/recipes/${id}/tree`, { headers: { authorization: `Bearer ${made.body.token}` } }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).versions.length, 1);
});
