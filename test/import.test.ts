import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adminClient, setup, jpeg } from './helpers.ts';
import { recipeFromHtml, parseIngredient } from '../src/import.ts';

const page = readFileSync(new URL('./pages/blog.html', import.meta.url), 'utf8');

test('reads Recipe data from JSON-LD inside @graph, with sections and entities', () => {
  const r = recipeFromHtml(page)!;
  assert.equal(r.content.title, 'Banana & Oat Bread');
  assert.equal(r.content.prepMinutes, 15);
  assert.equal(r.content.cookMinutes, 65);
  assert.equal(r.content.servings, 8);
  assert.deepEqual(r.content.steps.map((s) => s.text), ['Mash the bananas.', 'Bake 1 hour .']);
  assert.equal(r.imageUrl, 'https://img.example/b.jpg');
  assert.deepEqual(r.content.ingredients.map((i: any) => [i.qty, i.unit, i.item, i.text]), [
    [3, null, 'ripe bananas', undefined], [1.5, 'cups', 'rolled oats', undefined], [0.5, 'tsp', 'salt', undefined],
    [200, 'g', 'flour', undefined], [undefined, undefined, 'cinnamon', 'a pinch'], [undefined, undefined, 'Butter, for the tin', undefined]]);
});

test('a page without recipe data gives null', () => {
  assert.equal(recipeFromHtml('<html><script type="application/ld+json">{"@type":"Article"}</script></html>'), null);
  assert.equal(recipeFromHtml('<script type="application/ld+json">{oops</script>'), null);
});

test('ingredient lines', () => {
  assert.deepEqual(parseIngredient('2 eggs'), { item: 'eggs', qty: 2, unit: null });
  assert.deepEqual(parseIngredient('2 tablespoons of olive oil'), { item: 'olive oil', qty: 2, unit: 'tablespoons' });
  assert.deepEqual(parseIngredient('salt'), { item: 'salt' });
});

const html = (body: string, headers = {}) => new Response(body, { headers });
const withNet = (pages: Record<string, () => Response>, lookup = async () => [{ address: '93.184.216.34' }]) => {
  const seen: string[] = [];
  return { seen, net: { lookup, fetch: (async (u: any) => { seen.push(String(u)); return (pages[String(u)] ?? (() => new Response('', { status: 404 })))(); }) as any } };
};

test('import returns a draft and saves nothing', async () => {
  const { net } = withNet({ 'https://blog.example/bread': () => html(page) });
  const { admin } = await adminClient(setup(net));
  const { status, body } = await admin.post('/api/import', { url: 'https://blog.example/bread' });
  assert.equal(status, 200);
  assert.equal(body.content.title, 'Banana & Oat Bread');
  assert.equal(body.source, 'https://blog.example/bread');
  assert.deepEqual((await admin.get('/api/recipes')).body, []);
});

test('import refuses private, loopback and link-local addresses, also via DNS and redirects', async () => {
  const { net, seen } = withNet({ 'https://blog.example/go': () => new Response('', { status: 302, headers: { location: 'http://169.254.169.254/x' } }) });
  const { admin } = await adminClient(setup({ ...net, lookup: async (h: string) => [{ address: h === 'internal.example' ? '10.0.0.5' : '93.184.216.34' }] }));
  for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:a9fe:a9fe]/', 'http://[::ffff:0:a00:5]/', 'http://192.168.1.1/', 'http://internal.example/', 'https://blog.example/go', 'file:///etc/passwd'])
    assert.equal((await admin.post('/api/import', { url })).status, 400, url);
  assert.deepEqual(seen, ['https://blog.example/go']);
});

test('import says so when the page has no recipe data', async () => {
  const { net } = withNet({ 'https://x.example/': () => html('<p>hi</p>') });
  const { admin } = await adminClient(setup(net));
  const r = await admin.post('/api/import', { url: 'https://x.example/' });
  assert.equal(r.status, 422);
  assert.match(r.body.error, /Couldn't read a recipe/);
});

test('saving an imported Recipe makes it the importer\'s own, with Source, note and photo', async () => {
  const { net } = withNet({ 'https://img.example/b.jpg': () => new Response(jpeg()) });
  const { admin } = await adminClient(setup(net));
  const draft = recipeFromHtml(page)!;
  const { body: { id } } = await admin.post('/api/recipes', { ...draft.content, source: 'https://blog.example/bread', imageUrl: draft.imageUrl });
  const r = (await admin.get(`/api/recipes/${id}`)).body;
  assert.equal(r.source, 'https://blog.example/bread');
  assert.equal(r.fork, null);
  assert.equal(r.canManage, true);
  assert.ok(r.coverAt);
  assert.equal((await admin.get(`/api/recipes/${id}/versions`)).body[0].note, 'Imported from https://blog.example/bread');
});

test('a photo that cannot be fetched does not lose the Recipe', async () => {
  const { net } = withNet({});
  const { admin } = await adminClient(setup(net));
  const { status, body } = await admin.post('/api/recipes', { ...recipeFromHtml(page)!.content, source: 'https://b.example/', imageUrl: 'https://img.example/gone.jpg' });
  assert.equal(status, 201);
  assert.equal((await admin.get(`/api/recipes/${body.id}`)).body.coverAt, null);
});

test('amounts written as fractions, glued fractions and comma decimals', () => {
  for (const [line, qty, unit] of [['1/2 cup oil', .5, 'cup'], ['1½ cups milk', 1.5, 'cups'], ['1 ½ cups milk', 1.5, 'cups'],
    ['1 1/2 cups milk', 1.5, 'cups'], ['1,5 dl milk', 1.5, 'dl'], ['200g milk', 200, 'g']] as const)
    assert.deepEqual(parseIngredient(line), { item: line.endsWith('oil') ? 'oil' : 'milk', qty, unit }, line);
});

test('a range stays as words, with its unit', () => {
  for (const [line, text, item] of [['2-3 cloves garlic', '2-3 cloves', 'garlic'], ['1–2 cups flour', '1–2 cups', 'flour'],
    ['2 to 3 eggs', '2 to 3', 'eggs'], ['1½ - 2 tbsp. of oil', '1½ - 2 tbsp.', 'oil'], ['200g-300g flour', '200g-300g', 'flour']])
    assert.deepEqual(parseIngredient(line), { item, text }, line);
});

test('an unreadable amount stays whole as text', () => {
  for (const line of ['1/0 cup x', '1 1/0 cups x', '0/0 cup x', '1,500 g flour', '1/2/3 cup x', '1 / 2 cup x', '1-inch piece ginger', '2-3'])
    assert.deepEqual(parseIngredient(line), { item: line }, line);
});

test('a broken character code in a page is skipped', () => {
  const r = recipeFromHtml('<script type="application/ld+json">{"@type":"Recipe","name":"A&#99999999;B&#x110000;C"}</script>')!;
  assert.equal(r.content.title, 'ABC');
});

test('a download that stops, times out or has no body answers 502', async () => {
  const failing = (e: Error) => () => new Response(new ReadableStream({ start: (c) => c.error(e) }));
  const { net } = withNet({
    'https://x.example/stop': failing(new Error('aborted')),
    'https://x.example/slow': failing(new DOMException('timed out', 'TimeoutError')),
    'https://x.example/empty': () => new Response(null),
    'https://x.example/loc': () => new Response(null, { status: 302, headers: { location: 'http://[' } }),
  });
  const { admin } = await adminClient(setup(net));
  for (const path of ['stop', 'slow', 'empty', 'loc']) {
    const r = await admin.post('/api/import', { url: `https://x.example/${path}` });
    assert.equal(r.status, 502, path);
    assert.equal(r.body.error, "couldn't load that page", path);
  }
});

test('two amounts joined by a slash stay whole as text', () => {
  for (const l of ['500g/1lb beef', '1 cup/240ml milk']) assert.deepEqual(parseIngredient(l), { item: l });
});

test('a mixed fraction is never read as just its whole number', () => {
  for (const l of ['1 1/2-pound chicken', '2 1/2-inch pieces', '1 ½-pound chicken']) assert.deepEqual(parseIngredient(l), { item: l });
  for (const l of ['1 to 2-inch piece ginger', '1-2-pound chicken', '1 to 1 1/2-inch cubes', '10 to 12-ounce can tomatoes']) assert.deepEqual(parseIngredient(l), { item: l }, l);
  assert.deepEqual(parseIngredient('1 to 2 cups oil'), { item: 'oil', text: '1 to 2 cups' });
  assert.deepEqual(parseIngredient('1 1⁄2 cups oil'), { item: 'oil', qty: 1.5, unit: 'cups' });
});
