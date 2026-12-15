import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, pancakes } from './helpers.ts';

async function scene() {
  const { admin } = await adminClient();
  const { body: { id: breakfast } } = await admin.post('/api/categories', { name: 'Breakfast' });
  const { body: { id: dinner } } = await admin.post('/api/categories', { name: 'Dinner' });
  const mk = async (title: string, items: string[], category: number, tags: string[]) => {
    const { body: { id } } = await admin.post('/api/recipes', { ...pancakes(), title, ingredients: items.map((item) => ({ item, qty: 1 })) });
    await admin.put(`/api/recipes/${id}/labels`, { categoryId: category, tags });
    return id;
  };
  const a = await mk('Blueberry Pancakes', ['flour', 'blueberries'], breakfast, ['quick', 'sweet']);
  const b = await mk('Pasta Bake', ['pasta', 'Flour'], dinner, ['quick']);
  const c = await mk('Pancake Tower', ['eggs'], breakfast, ['sweet']);
  const titles = async (qs: string) => (await admin.get('/api/recipes?' + qs)).body.map((r: any) => r.title).sort();
  return { admin, a, b, c, breakfast, dinner, titles };
}

test('title search finds partial matches, case-insensitive', async () => {
  const { titles } = await scene();
  assert.deepEqual(await titles('q=PANCAKE'), ['Blueberry Pancakes', 'Pancake Tower']);
  assert.deepEqual(await titles('q=bake'), ['Pasta Bake']);
  assert.deepEqual(await titles('q=zzz'), []);
});

test('Ingredient search finds recipes containing that item', async () => {
  const { titles } = await scene();
  assert.deepEqual(await titles('ingredient=flour'), ['Blueberry Pancakes', 'Pasta Bake']);
  assert.deepEqual(await titles('ingredient=berr'), ['Blueberry Pancakes']);
});

test('Category and Tag filters combine with text search', async () => {
  const { titles, breakfast } = await scene();
  assert.deepEqual(await titles('category=' + breakfast), ['Blueberry Pancakes', 'Pancake Tower']);
  assert.deepEqual(await titles('tag=quick'), ['Blueberry Pancakes', 'Pasta Bake']);
  assert.deepEqual(await titles(`category=${breakfast}&tag=quick`), ['Blueberry Pancakes']);
  assert.deepEqual(await titles(`category=${breakfast}&tag=sweet&q=tower`), ['Pancake Tower']);
});

test('search uses the latest Main line Version, not Branches', async () => {
  const { admin, a, titles } = await scene();
  const base = (await admin.get('/api/recipes/' + a)).body.content;
  const { body: { id: bid } } = await admin.post(`/api/recipes/${a}/branches`, { name: 'x' });
  await admin.put('/api/recipes/' + a, { branch: bid, content: { ...base, title: 'Branch Only Title' }, note: 'n' });
  assert.deepEqual(await titles('q=branch only'), []);
  await admin.put('/api/recipes/' + a, { content: { ...base, title: 'Renamed Crepes' }, note: 'n' });
  assert.deepEqual(await titles('q=crepes'), ['Renamed Crepes']);
  assert.deepEqual(await titles('q=blueberry'), []);
});

test('text search also matches tags and Category names, ignoring case', async () => {
  const { titles } = await scene();
  assert.deepEqual(await titles('q=SWEET'), ['Blueberry Pancakes', 'Pancake Tower']);
  assert.deepEqual(await titles('q=breakfast'), ['Blueberry Pancakes', 'Pancake Tower']);
  assert.deepEqual(await titles('q=dinner&tag=quick'), ['Pasta Bake']);
});
