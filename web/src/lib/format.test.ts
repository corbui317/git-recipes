import { expect, test, vi } from 'vitest';
import { amount, changeLabel, mins, show, today } from './format';

test('amount shows a quantity with its unit, else the free text', () => {
  expect(amount({ qty: 200, unit: 'g' })).toBe('200 g');
  expect(amount({ qty: 2, unit: null })).toBe('2');
  expect(amount({ text: 'a pinch' })).toBe('a pinch');
  expect(amount({})).toBe('');
});
test('mins fills gaps with a dash', () => {
  expect(mins({ prepMinutes: null, cookMinutes: 20, servings: 4 })).toBe('Prep – min · Cook 20 min · Serves 4');
});
test('show handles ingredients, steps, plain values and order lists', () => {
  expect(show({ item: 'flour', qty: 1, unit: 'cup' })).toBe('1 cup flour');
  expect(show({ text: 'Stir' })).toBe('Stir');
  expect(show('Pancakes')).toBe('Pancakes');
  expect(show(['a'])).toBe('');
  expect(show(null)).toBe('');
});
test('changeLabel names reorders and other changes', () => {
  expect(changeLabel({ key: 'stepOrder', kind: 'changed' })).toBe('steps reordered');
  expect(changeLabel({ key: 'ingredientOrder', kind: 'changed' })).toBe('ingredients reordered');
  expect(changeLabel({ key: 'ingredient:abc', kind: 'added' })).toBe('ingredient added');
});
test('today is the local date, not the UTC one', () => {
  vi.stubEnv('TZ', 'America/New_York');
  vi.useFakeTimers({ now: new Date('2026-03-02T01:00:00Z') });
  expect(today()).toBe('2026-03-01');
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
