import { expect, test } from 'vitest';
import { ingRow, moveRow, stepRow, toContent, toIngredient } from './recipeForm';

test('a number is a quantity with its unit, other text stays text', () => {
  expect(toIngredient({ id: 'a', amt: '200', unit: 'g', item: ' flour ' })).toEqual({ id: 'a', item: 'flour', qty: 200, unit: 'g' });
  expect(toIngredient({ id: 'b', amt: '1.5', unit: '', item: 'milk' })).toEqual({ id: 'b', item: 'milk', qty: 1.5, unit: null });
  expect(toIngredient({ id: 'c', amt: 'a pinch', unit: 'x', item: 'salt' })).toEqual({ id: 'c', item: 'salt', text: 'a pinch' });
  expect(toIngredient({ id: 'd', amt: '', unit: '', item: 'oil' })).toEqual({ id: 'd', item: 'oil' });
});
test('rows keep their ids through a round trip and new rows get one', () => {
  expect(ingRow({ id: 'k', qty: 2, unit: 'cup', item: 'oats' })).toEqual({ id: 'k', amt: '2', unit: 'cup', item: 'oats' });
  expect(ingRow().id).toMatch(/^[a-z0-9]{8}$/);
  expect(stepRow({ id: 's', text: 'Mix' })).toEqual({ id: 's', text: 'Mix' });
});
test('toContent drops empty rows and turns blanks into null', () => {
  const c = toContent({ title: 'T', prep: '', cook: '5', servings: '4', notes: '' }, [ingRow({ item: 'a' }), ingRow()], [stepRow({ text: ' x ' }), stepRow()]);
  expect(c.prepMinutes).toBeNull();
  expect(c.cookMinutes).toBe(5);
  expect(c.ingredients).toHaveLength(1);
  expect(c.steps.map((s) => s.text)).toEqual(['x']);
});
test('moveRow moves within bounds and ignores the ends', () => {
  expect(moveRow([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
  expect(moveRow([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
  expect(moveRow([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
});
test('a long stored amount shows 2 decimals and is kept exactly until retyped', () => {
  const row = ingRow({ id: 'q', qty: 0.6667, unit: 'cup', item: 'oats' });
  expect(row.amt).toBe('0.67');
  expect(toIngredient(row).qty).toBe(0.6667);
  expect(toIngredient({ ...row, amt: '1' }).qty).toBe(1);
});
