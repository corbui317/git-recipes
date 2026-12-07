import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, pancakes } from './helpers.ts';

async function twoVersions() {
  const { admin, t } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const v1 = (await admin.get('/api/recipes/' + id)).body;
  const c = v1.content;
  const edited = {
    ...c,
    servings: 6, prepMinutes: 5, notes: 'Use cream',
    ingredients: [
      { ...c.ingredients[0] },
      { ...c.ingredients[1], qty: 1 },
      { item: 'milk', qty: 1, unit: 'cup' },
    ],
    steps: [{ ...c.steps[0], text: 'Whisk' }, { text: 'Rest' }],
  };
  await admin.put('/api/recipes/' + id, { content: edited, note: 'rework' });
  const hist = (await admin.get(`/api/recipes/${id}/versions`)).body;
  return { admin, t, id, v1: hist[1].id, v2: hist[0].id };
}

test('Comparison lists added, removed and changed Ingredients with old and new amounts', async () => {
  const { admin, id, v1, v2 } = await twoVersions();
  const r = await admin.get(`/api/recipes/${id}/compare?from=${v1}&to=${v2}`);
  assert.equal(r.status, 200);
  const ing = r.body.changes.filter((c: any) => c.key.startsWith('ingredient:'));
  const by = (k: string) => ing.find((c: any) => c.kind === k);
  assert.equal(by('changed').from.qty, 2);
  assert.equal(by('changed').to.qty, 1);
  assert.equal(by('changed').to.item, 'butter');
  assert.equal(by('added').to.item, 'milk');
  assert.equal(by('removed').from.text, 'a pinch');
  assert.equal(ing.length, 3);
});

test('Comparison shows changed Steps, times, Servings and Notes', async () => {
  const { admin, id, v1, v2 } = await twoVersions();
  const { changes } = (await admin.get(`/api/recipes/${id}/compare?from=${v1}&to=${v2}`)).body;
  const get = (k: string) => changes.find((c: any) => c.key === k);
  assert.deepEqual([get('servings').from, get('servings').to], [4, 6]);
  assert.deepEqual([get('prepMinutes').from, get('prepMinutes').to], [10, 5]);
  assert.equal(get('cookMinutes'), undefined);
  assert.equal(get('notes').to, 'Use cream');
  const steps = changes.filter((c: any) => c.key.startsWith('step:'));
  assert.deepEqual(steps.map((s: any) => s.kind).sort(), ['added', 'changed', 'removed']);
  assert.equal(steps.find((s: any) => s.kind === 'changed').to.text, 'Whisk');
});

test('comparing a Version with itself shows no changes', async () => {
  const { admin, id, v1 } = await twoVersions();
  const r = await admin.get(`/api/recipes/${id}/compare?from=${v1}&to=${v1}`);
  assert.deepEqual(r.body.changes, []);
});

test('compare rejects unknown versions', async () => {
  const { admin, id, v1 } = await twoVersions();
  assert.equal((await admin.get(`/api/recipes/${id}/compare?from=${v1}&to=99999`)).status, 404);
});
