import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, pancakes } from './helpers.ts';

async function scene() {
  const { admin, t } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const base = (await admin.get('/api/recipes/' + id)).body.content;
  const { body: { id: bid } } = await admin.post(`/api/recipes/${id}/branches`, { name: 'test' });
  const save = (content: any, branch?: number) =>
    admin.put('/api/recipes/' + id, { content, note: 'edit', branch });
  return { admin, t, id, bid, base, save };
}

test('merging with no Main line changes saves one Version equal to the Branch tip', async () => {
  const { admin, id, bid, base, save } = await scene();
  await save({ ...base, servings: 8, steps: [...base.steps, { text: 'Serve' }] }, bid);
  await save({ ...base, servings: 8, notes: 'tip', steps: [...base.steps, { text: 'Serve' }] }, bid);
  const tip = (await admin.get(`/api/recipes/${id}?branch=${bid}`)).body.content;
  const r = await admin.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'oat milk works' });
  assert.equal(r.status, 200);
  const main = (await admin.get('/api/recipes/' + id)).body;
  assert.deepEqual(main.content, tip);
  assert.equal(main.version.n, 2);
  assert.equal((await admin.get(`/api/recipes/${id}/versions`)).body[0].note, 'oat milk works');
});

test('non-conflicting changes from both sides are combined automatically', async () => {
  const { admin, id, bid, base, save } = await scene();
  await save({ ...base, notes: 'branch notes' }, bid);
  await save({ ...base, servings: 6 });
  const r = await admin.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'both' });
  assert.equal(r.status, 200);
  const c = (await admin.get('/api/recipes/' + id)).body.content;
  assert.equal(c.notes, 'branch notes');
  assert.equal(c.servings, 6);
});

test('each Conflict is reported and must be resolved before the Merge saves', async () => {
  const { admin, id, bid, base, save } = await scene();
  const butterBranch = base.ingredients.map((i: any) => (i.item === 'butter' ? { ...i, qty: 1 } : i));
  const butterMain = base.ingredients.map((i: any) => (i.item === 'butter' ? { ...i, qty: 3 } : i));
  await save({ ...base, ingredients: butterBranch, notes: 'branch notes' }, bid);
  await save({ ...base, ingredients: butterMain });
  const url = `/api/recipes/${id}/branches/${bid}/merge`;
  const preview = (await admin.get(url)).body;
  assert.deepEqual(preview.conflicts, ['ingredient:' + base.ingredients[1].id]);
  const refused = await admin.post(url, { note: 'merge' });
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body.conflicts, preview.conflicts);
  assert.equal((await admin.get('/api/recipes/' + id)).body.version.n, 2);
  const ok = await admin.post(url, { note: 'merge', choices: { [preview.conflicts[0]]: 'theirs' } });
  assert.equal(ok.status, 200);
  const c = (await admin.get('/api/recipes/' + id)).body.content;
  assert.equal(c.ingredients[1].qty, 1);
  assert.equal(c.notes, 'branch notes');
});

test('choosing the Main line side keeps it', async () => {
  const { admin, id, bid, base, save } = await scene();
  await save({ ...base, notes: 'branch' }, bid);
  await save({ ...base, notes: 'main' });
  const url = `/api/recipes/${id}/branches/${bid}/merge`;
  await admin.post(url, { note: 'm', choices: { notes: 'ours' } });
  assert.equal((await admin.get('/api/recipes/' + id)).body.content.notes, 'main');
});

test('merged Branch history stays viewable; a merged Branch cannot be thrown away', async () => {
  const { admin, id, bid, base, save } = await scene();
  await save({ ...base, notes: 'branch' }, bid);
  await admin.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'm' });
  const hist = (await admin.get(`/api/recipes/${id}/versions?branch=${bid}`)).body;
  assert.equal(hist.length, 2);
  assert.equal((await admin.get('/api/recipes/' + id)).body.branches[0].merged, 1);
  assert.equal((await admin.del(`/api/recipes/${id}/branches/${bid}`)).status, 409);
  assert.equal((await save(base, bid)).status, 409);
});

test('only the Owner or a Contributor can merge', async () => {
  const { admin, t, id, bid } = await scene();
  const inv = (await admin.post('/api/invites')).body.token;
  const bob = t.client();
  await bob.post('/api/signup', { name: 'bob', password: 'pw-good-pass1', invite: inv });
  assert.equal((await bob.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'm' })).status, 403);
});

test('a choice other than ours, theirs or empty answers 400 and saves nothing', async () => {
  const { admin, id, bid, base, save } = await scene();
  await save({ ...base, notes: 'branch' }, bid);
  await save({ ...base, notes: 'main' });
  const url = `/api/recipes/${id}/branches/${bid}/merge`;
  for (const choices of [{ notes: 'keep mine' }, { notes: 'OURS' }, { notes: 1 }, ['ours'], 'ours'])
    assert.equal((await admin.post(url, { note: 'm', choices })).status, 400, JSON.stringify(choices));
  for (const choices of [null, {}, { notes: '' }]) {
    const r = await admin.post(url, { note: 'm', choices });
    assert.equal(r.status, 409, JSON.stringify(choices));
    assert.deepEqual(r.body.conflicts, ['notes']);
  }
  assert.equal((await admin.get('/api/recipes/' + id)).body.version.n, 2);
});
