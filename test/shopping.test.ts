import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

const recipe = (title: string, ingredients: any[], servings = 4) => ({ ...pancakes(), title, ingredients, servings });
const flat = (b: any) => b.lines.map((l: any) => [l.item, l.qty, l.unit, l.text, l.extra, l.ticked]);

test('same item and unit add up; units stay separate; text lines show once', async () => {
  const { admin } = await adminClient();
  const { body: { id: a } } = await admin.post('/api/recipes', recipe('A', [{ item: 'Flour', qty: 200, unit: 'g' }, { item: 'milk', qty: 1, unit: 'cup' }, { item: 'salt', text: 'a pinch' }]));
  const { body: { id: b } } = await admin.post('/api/recipes', recipe('B', [{ item: 'flour', qty: 300, unit: 'g' }, { item: 'flour', qty: 1, unit: 'cup' }, { item: 'salt', text: 'a pinch' }], 2));
  await admin.post('/api/shopping/recipes', { recipeId: a, servings: 4 });
  await admin.post('/api/shopping/recipes', { recipeId: b, servings: 2 });
  const { body } = await admin.get('/api/shopping');
  assert.deepEqual(flat(body), [
    ['Flour', 500, 'g', null, false, false], ['flour', 1, 'cup', null, false, false],
    ['milk', 1, 'cup', null, false, false], ['salt', null, null, 'a pinch', false, false]].sort((x, y) => String(x[0]).toLowerCase().localeCompare(String(y[0]).toLowerCase())));
  assert.deepEqual(body.recipes.map((r: any) => [r.title, r.servings]), [['A', 4], ['B', 2]]);
});

test('text-only lines with the same words but different items stay separate', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', recipe('A', [{ item: 'salt', text: 'a pinch' }, { item: 'pepper', text: 'a pinch' }]));
  await admin.post('/api/shopping/recipes', { recipeId: id, servings: 4 });
  assert.deepEqual(flat((await admin.get('/api/shopping')).body), [['pepper', null, null, 'a pinch', false, false], ['salt', null, null, 'a pinch', false, false]]);
});

test('removing a Recipe takes back exactly its amounts', async () => {
  const { admin } = await adminClient();
  const { body: { id: a } } = await admin.post('/api/recipes', recipe('A', [{ item: 'flour', qty: 200, unit: 'g' }, { item: 'salt', text: 'a pinch' }]));
  const { body: { id: b } } = await admin.post('/api/recipes', recipe('B', [{ item: 'flour', qty: 100, unit: 'g' }]));
  const { body: { id: addA } } = await admin.post('/api/shopping/recipes', { recipeId: a, servings: 8 });
  await admin.post('/api/shopping/recipes', { recipeId: b, servings: 4 });
  assert.equal((await admin.get('/api/shopping')).body.lines.find((l: any) => l.item === 'flour').qty, 500);
  await admin.del(`/api/shopping/recipes/${addA}`);
  assert.deepEqual(flat((await admin.get('/api/shopping')).body), [['flour', 100, 'g', null, false, false]]);
});

test('extra items, ticking and clearing ticked', async () => {
  const { admin } = await adminClient();
  const { body: { id: a } } = await admin.post('/api/recipes', recipe('A', [{ item: 'flour', qty: 200, unit: 'g' }, { item: 'eggs', qty: 2 }]));
  await admin.post('/api/shopping/recipes', { recipeId: a, servings: 4 });
  const { body: { id: soap } } = await admin.post('/api/shopping/items', { text: 'Soap' });
  await admin.post('/api/shopping/items', { text: 'Bread' });
  const lines = () => admin.get('/api/shopping').then((r) => r.body);
  const flour = (await lines()).lines.find((l: any) => l.item === 'flour');
  await admin.patch(`/api/shopping/lines/${soap}`, { ticked: true });
  await admin.patch(`/api/shopping/lines/${flour.id}`, { ticked: true });
  await admin.del('/api/shopping/ticked');
  assert.deepEqual((await lines()).lines.map((l: any) => l.item), ['eggs', 'Bread']);
});

test('each Cook has their own list', async () => {
  const { t, admin } = await adminClient();
  const cook = await cookClient(t, admin, 'cook');
  await admin.post('/api/shopping/items', { text: 'Soap' });
  assert.deepEqual((await cook.get('/api/shopping')).body.lines, []);
  const { body: { id } } = await admin.post('/api/shopping/items', { text: 'Tea' });
  assert.equal((await cook.patch(`/api/shopping/lines/${id}`, { ticked: true })).status, 404);
});

test('deleting a Recipe removes it from lists', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', recipe('A', [{ item: 'flour', qty: 200, unit: 'g' }]));
  await admin.post('/api/shopping/recipes', { recipeId: id, servings: 4 });
  await admin.del(`/api/recipes/${id}`);
  assert.deepEqual((await admin.get('/api/shopping')).body, { recipes: [], lines: [] });
});

test('adding a Recipe unticks only the lines it adds an amount to', async () => {
  const { admin } = await adminClient();
  const { body: { id: a } } = await admin.post('/api/recipes', recipe('A', [{ item: 'flour', qty: 200, unit: 'g' }, { item: 'eggs', qty: 2 }, { item: 'salt', text: 'a pinch' }]));
  const { body: { id: b } } = await admin.post('/api/recipes', recipe('B', [{ item: 'Flour', qty: 200, unit: 'g' }, { item: 'salt', text: 'a pinch' }]));
  await admin.post('/api/shopping/recipes', { recipeId: a, servings: 4 });
  await admin.post('/api/shopping/items', { text: 'flour' });
  for (const l of (await admin.get('/api/shopping')).body.lines) await admin.patch(`/api/shopping/lines/${l.id}`, { ticked: true });
  await admin.post('/api/shopping/recipes', { recipeId: b, servings: 4 });
  assert.deepEqual(flat((await admin.get('/api/shopping')).body), [
    ['eggs', 2, null, null, false, true], ['flour', 400, 'g', null, false, false],
    ['salt', null, null, 'a pinch', false, true], ['flour', null, null, null, true, true]]);
});
