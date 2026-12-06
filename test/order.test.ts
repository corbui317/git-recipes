import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';
import { keepIds } from '../public/ids.js';

async function scene() {
  const { admin, t } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const base = (await admin.get('/api/recipes/' + id)).body.content;
  const { body: { id: bid } } = await admin.post(`/api/recipes/${id}/branches`, { name: 'test' });
  const save = (content: any, branch?: number) => admin.put('/api/recipes/' + id, { content, note: 'edit', branch });
  const main = async () => (await admin.get('/api/recipes/' + id)).body.content;
  return { admin, t, id, bid, base, save, main };
}
const texts = (c: any) => c.steps.map((s: any) => s.text);

test('a Step inserted on the Original lands in the same place in the Fork after a Pull', async () => {
  const { admin, t } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const base = (await admin.get('/api/recipes/' + id)).body.content;
  const { body: { id: fid } } = await bob.post(`/api/recipes/${id}/fork`);
  await admin.put('/api/recipes/' + id, { content: { ...base, steps: [base.steps[0], { text: 'Rest' }, base.steps[1]] }, note: 'rest' });
  await bob.put('/api/recipes/' + fid, { content: { ...base, notes: 'fork notes' }, note: 'notes' });
  assert.equal((await bob.post(`/api/recipes/${fid}/pull`, { note: 'pull' })).status, 200);
  assert.deepEqual(texts((await bob.get('/api/recipes/' + fid)).body.content), ['Mix', 'Rest', 'Fry']);
});

test('a Branch that only reorders Steps keeps its order when merged after the Main line changed', async () => {
  const { admin, id, bid, base, save, main } = await scene();
  await save({ ...base, steps: [base.steps[1], base.steps[0]] }, bid);
  await save({ ...base, notes: 'main notes', steps: [...base.steps, { text: 'Serve' }] });
  const preview = (await admin.get(`/api/recipes/${id}/branches/${bid}/merge`)).body;
  assert.deepEqual(preview.changes.map((c: any) => c.key), ['stepOrder']);
  assert.equal((await admin.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'm' })).status, 200);
  const c = await main();
  assert.deepEqual(texts(c), ['Fry', 'Mix', 'Serve']);
  assert.equal(c.notes, 'main notes');
});

test('reordering on both sides differently is a Conflict', async () => {
  const { admin, id, base, save, main } = await scene();
  await save({ ...base, steps: [...base.steps, { id: 'c', text: 'Serve' }] });
  const [a, b, c] = (await main()).steps;
  const { body: { id: bid } } = await admin.post(`/api/recipes/${id}/branches`, { name: 'order' });
  await save({ ...base, steps: [c, a, b] });
  await save({ ...base, steps: [b, a, c] }, bid);
  const r = await admin.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'm' });
  assert.equal(r.status, 409);
  assert.deepEqual(r.body.conflicts, ['stepOrder']);
  await admin.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'm', choices: { stepOrder: 'theirs' } });
  assert.deepEqual(texts(await main()), ['Fry', 'Mix', 'Serve']);
});

test('Comparison shows a reorder-only Version as a change', async () => {
  const { admin, id, base, save } = await scene();
  await save({ ...base, steps: [base.steps[1], base.steps[0]] });
  const [to, from] = (await admin.get(`/api/recipes/${id}/versions`)).body;
  const r = await admin.get(`/api/recipes/${id}/compare?from=${from.id}&to=${to.id}`);
  assert.deepEqual(r.body.changes.map((c: any) => [c.key, c.kind]), [['stepOrder', 'changed']]);
});

test('adding a Step is not reported as a reorder', async () => {
  const { admin, id, base, save } = await scene();
  await save({ ...base, steps: [{ text: 'Whisk' }, ...base.steps] });
  const [to, from] = (await admin.get(`/api/recipes/${id}/versions`)).body;
  const r = await admin.get(`/api/recipes/${id}/compare?from=${from.id}&to=${to.id}`);
  assert.deepEqual(r.body.changes.map((c: any) => c.kind), ['added']);
});

test('Merge honours skipped changes even when the Main line has not moved', async () => {
  const { admin, id, bid, base, save, main } = await scene();
  await save({ ...base, notes: 'branch notes', servings: 8 }, bid);
  await admin.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'm', choices: { notes: 'ours' } });
  const c = await main();
  assert.equal(c.notes, base.notes);
  assert.equal(c.servings, 8);
});

test('duplicate or non-string ids are refused', async () => {
  const { admin } = await adminClient();
  const dup = { ...pancakes(), steps: [{ id: 'a', text: 'Mix' }, { id: 'a', text: 'Fry' }] };
  assert.equal((await admin.post('/api/recipes', dup)).status, 400);
  const num = { ...pancakes(), steps: [{ id: 1, text: 'Mix' }] };
  assert.equal((await admin.post('/api/recipes', num)).status, 400);
});

test('browser editing keeps ids: inserted lines are new, edited lines keep theirs', () => {
  const old = [{ id: 'a', text: 'Mix' }, { id: 'b', text: 'Fry' }, { id: 'c', text: 'Serve' }];
  const key = (s: any) => s.text;
  const ids = (next: string[]) => keepIds(old, next.map((text) => ({ text })), key).map((s: any) => s.id);
  assert.deepEqual(ids(['Whisk', 'Mix', 'Fry', 'Serve']), [undefined, 'a', 'b', 'c']);
  assert.deepEqual(ids(['Mix', 'Fry well', 'Serve']), ['a', 'b', 'c']);
  assert.deepEqual(ids(['Serve', 'Mix', 'Fry']), ['c', 'a', 'b']);
  assert.deepEqual(ids(['Mix', 'Serve']), ['a', 'c']);
});
