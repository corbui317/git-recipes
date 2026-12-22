import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

test('creating a Recipe saves Version 1 and makes the creator Owner', async () => {
  const { admin, t } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  const r = await bob.post('/api/recipes', pancakes());
  assert.equal(r.status, 201);
  const rec = (await bob.get('/api/recipes/' + r.body.id)).body;
  assert.equal(rec.ownerName, 'bob');
  assert.equal(rec.version.n, 1);
  assert.equal(rec.content.title, 'Pancakes');
  assert.equal(rec.content.ingredients[2].text, 'a pinch');
  assert.equal(rec.content.ingredients[0].qty, 200);
  const hist = (await bob.get(`/api/recipes/${r.body.id}/versions`)).body;
  assert.equal(hist.length, 1);
});

test('Owner saves a new Version only with a Change note', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const content = { ...pancakes(), servings: 6 };
  assert.equal((await admin.put('/api/recipes/' + id, { content })).status, 400);
  const r = await admin.put('/api/recipes/' + id, { content, note: 'more servings' });
  assert.equal(r.status, 200);
  const rec = (await admin.get('/api/recipes/' + id)).body;
  assert.equal(rec.version.n, 2);
  assert.equal(rec.content.servings, 6);
});

test('non-owners cannot save Versions', async () => {
  const { admin, t } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const r = await bob.put('/api/recipes/' + id, { content: pancakes(), note: 'x' });
  assert.equal(r.status, 403);
  assert.equal((await bob.get('/api/recipes/' + id)).body.canEdit, false);
});

test('any Cook lists all Recipes, history and opens a past Version', async () => {
  const { admin, t } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  await admin.put('/api/recipes/' + id, { content: { ...pancakes(), notes: 'new' }, note: 'tweak notes' });
  const list = (await bob.get('/api/recipes')).body;
  assert.deepEqual(list.map((r: any) => r.title), ['Pancakes']);
  const hist = (await bob.get(`/api/recipes/${id}/versions`)).body;
  assert.equal(hist.length, 2);
  assert.equal(hist[0].note, 'tweak notes');
  assert.equal(hist[0].authorName, 'admin');
  assert.ok(hist[0].createdAt);
  const old = (await bob.get(`/api/recipes/${id}/versions/${hist[1].id}`)).body;
  assert.equal(old.content.notes, 'Use oat milk if needed');
});

test('Ingredients and Steps keep stable identities across Versions', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const v1 = (await admin.get('/api/recipes/' + id)).body.content;
  const edited = { ...v1, ingredients: [{ ...v1.ingredients[1], qty: 1 }, ...v1.ingredients.filter((_: any, i: number) => i !== 1), { item: 'milk', qty: 1, unit: 'cup' }] };
  await admin.put('/api/recipes/' + id, { content: edited, note: 'less butter, add milk' });
  const v2 = (await admin.get('/api/recipes/' + id)).body.content;
  const ids1 = v1.ingredients.map((i: any) => i.id);
  assert.ok(ids1.every(Boolean));
  assert.equal(v2.ingredients[0].id, ids1[1]);
  assert.equal(v2.steps[0].id, v1.steps[0].id);
  assert.ok(!ids1.includes(v2.ingredients[3].id));
});

test('invalid recipes are rejected', async () => {
  const { admin } = await adminClient();
  assert.equal((await admin.post('/api/recipes', { ...pancakes(), title: '' })).status, 400);
  assert.equal((await admin.post('/api/recipes', { ...pancakes(), servings: 0 })).status, 400);
});

test('ingredient and step ids that could break out of HTML are refused', async () => {
  const { admin } = await adminClient();
  const bad = { ...pancakes(), ingredients: [{ id: 'x"><img src=x onerror=alert(1)>', item: 'egg' }] };
  assert.equal((await admin.post('/api/recipes', bad)).status, 400);
  assert.equal((await admin.post('/api/recipes', { ...pancakes(), steps: [{ id: 'a b', text: 'Mix' }] })).status, 400);
  assert.equal((await admin.post('/api/recipes', { ...pancakes(), steps: [{ id: 'step_1-a', text: 'Mix' }] })).status, 201);
});

test('a save from a stale Version answers 409 with who saved in between, and can be repeated on top', async () => {
  const { admin, t } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  await admin.put(`/api/recipes/${id}/contributors/${bob.id}`);
  const opened = (await admin.get('/api/recipes/' + id)).body.version.id;
  await bob.put('/api/recipes/' + id, { content: { ...pancakes(), notes: 'bob' }, note: 'bob', baseVersionId: opened });

  const mine = { content: { ...pancakes(), notes: 'admin' }, note: 'admin', baseVersionId: opened };
  const stale = await admin.put('/api/recipes/' + id, mine);
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /^bob saved/);
  assert.equal((await admin.get('/api/recipes/' + id)).body.content.notes, 'bob');

  const again = await admin.put('/api/recipes/' + id, { ...mine, baseVersionId: stale.body.newestVersionId });
  assert.equal(again.status, 200);
  assert.equal((await admin.get('/api/recipes/' + id)).body.content.notes, 'admin');
});

test('a save that names no Version works as before, and a bad one answers 400', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  await admin.put('/api/recipes/' + id, { content: pancakes(), note: 'a' });
  assert.equal((await admin.put('/api/recipes/' + id, { content: pancakes(), note: 'b' })).status, 200);
  assert.equal((await admin.put('/api/recipes/' + id, { content: pancakes(), note: 'c', baseVersionId: '1' })).status, 400);
});
