import { expect, test } from 'vitest';
import { back, changedContent, draftOf, hasChanges, keptStep, loadPlace, next, placeKey, saveKinds, savePlace, tick, type Place } from './cook';
import type { Content } from './types';

const steps = [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C' }];

test('Next ticks the Step it leaves and says when the last one is done; Back leaves ticks alone', () => {
  expect(next(steps, { ticks: [], current: 'a' })).toEqual({ ticks: ['a'], current: 'b', done: false });
  expect(next(steps, { ticks: [], current: 'c' })).toEqual({ ticks: ['c'], current: 'c', done: true });
  expect(next([], { ticks: ['i'], current: null })).toEqual({ ticks: ['i'], current: null, done: true });
  expect(back(steps, { ticks: ['a'], current: 'b' })).toEqual({ ticks: ['a'], current: 'a' });
  expect(back(steps, { ticks: [], current: 'a' }).current).toBe('a');
});
test('ticking by hand moves to the next unticked Step; unticking and Ingredients do not move', () => {
  expect(tick(steps, { ticks: ['b'], current: 'a' }, 'a', true).current).toBe('c');
  expect(tick(steps, { ticks: ['b'], current: 'c' }, 'c', true).current).toBe('a');
  expect(tick(steps, { ticks: ['a', 'b'], current: 'b' }, 'c', true).current).toBe('b');
  expect(tick(steps, { ticks: ['a'], current: 'b' }, 'a', false)).toEqual({ ticks: [], current: 'b' });
  expect(tick(steps, { ticks: [], current: 'b' }, 'flour', true)).toEqual({ ticks: ['flour'], current: 'b' });
});

test('a removed current Step keeps its position', () => {
  const [a, b, c] = steps;
  expect(keptStep(steps, [a, c], 'c')).toBe('c');
  expect(keptStep(steps, [a, c], 'b')).toBe('c');
  expect(keptStep(steps, [a, b], 'c')).toBe('b');
  expect(keptStep(steps, [], 'a')).toBeNull();
});
test('where a change may be saved', () => {
  const who = { mine: false, canEdit: true, onBranch: false, merged: false };
  expect(saveKinds(who)).toEqual(['branch', 'fork']);
  expect(saveKinds({ ...who, onBranch: true })).toEqual(['same', 'fork']);
  expect(saveKinds({ ...who, onBranch: true, merged: true })).toEqual(['fork']);
  expect(saveKinds({ ...who, mine: true })).toEqual(['same']);
  expect(saveKinds({ ...who, mine: true, onBranch: true, merged: true })).toEqual(['fork']);
  expect(saveKinds({ ...who, canEdit: false })).toEqual(['fork']);
  expect(saveKinds({ ...who, mine: true, onBranch: true, canEdit: false })).toEqual(['fork']); // removed as Contributor mid-cook
});

const memory = () => {
  const m = new Map<string, string>();
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  return { m, store: () => s };
};
const place: Place = { versionId: 3, servings: 8, ticks: ['a'], current: 'b', draft: null, mine: false };

test('a place is kept for 12 hours, per Cook, Recipe and line', () => {
  const { m, store } = memory(), key = placeKey(1, 2, null);
  expect(new Set([key, placeKey(9, 2, null), placeKey(1, 2, 5)]).size).toBe(3);
  savePlace(key, place, 1000, store);
  expect(loadPlace(key, 1000 + 12 * 3600e3, store)).toEqual(place);
  expect(loadPlace(key, 1001 + 12 * 3600e3, store)).toBeNull();
  expect(m.size).toBe(0);
});
test('unreadable or blocked storage is ignored', () => {
  const { m, store } = memory();
  for (const bad of ['{', '0', '{"versionId":"3"}', JSON.stringify({ ...place, at: 1, draft: { ings: [{}], steps: [] } })]) {
    m.set('k', bad);
    expect(loadPlace('k', 2, store), bad).toBeNull();
    expect(m.size).toBe(0);
  }
  const blocked = () => { throw new Error('blocked'); };
  expect(loadPlace('k', 2, blocked)).toBeNull();
  expect(() => savePlace('k', place, 2, blocked)).not.toThrow();
});

const saved: Content = {
  title: 'T', prepMinutes: null, cookMinutes: null, servings: 3, notes: '', steps,
  ingredients: [
    { id: 'f', item: 'flour ', qty: 200, unit: 'g', text: null },
    { id: 'e', item: 'eggs', qty: 2, unit: null, text: null },
    { id: 's', item: 'salt', qty: null, unit: null, text: 'a pinch' },
  ],
};
// cooked for 4 from 3, as the server scales it
const shown: Content = { ...saved, servings: 4, ingredients: [{ ...saved.ingredients[0], qty: 266.67 }, { ...saved.ingredients[1], qty: 2.67 }, saved.ingredients[2]] };
const back4 = (qty: number) => Math.round((qty * 4) / 3 * 100) / 100;

test('untouched lines are saved exactly as stored', () => {
  const d = draftOf(saved, shown);
  expect(changedContent(saved, shown, d)).toEqual(saved);
  expect(hasChanges(saved, shown, d)).toBe(false);
  expect(hasChanges(saved, shown, { ...d, ings: [...d.ings, { id: 'n', amt: '', unit: '', item: '' }] })).toBe(false);
});
test('a typed amount is converted back so it scales to what was typed; words are kept as typed', () => {
  const d = draftOf(saved, shown);
  d.ings[0] = { ...d.ings[0], item: 'rye flour' };
  d.ings[1] = { ...d.ings[1], amt: '5' };
  d.ings[2] = { ...d.ings[2], amt: 'two pinches' };
  const c = changedContent(saved, shown, d);
  expect(c.servings).toBe(3);
  expect(c.ingredients[0]).toMatchObject({ item: 'rye flour', qty: 200 });
  expect(c.ingredients[1].qty).toBe(3.75);
  expect(c.ingredients[2]).toMatchObject({ text: 'two pinches' });
  for (const typed of [1, 2, 5, 7, 0.25, 100, 333.33]) {
    const one = draftOf(saved, shown);
    one.ings[1] = { ...one.ings[1], amt: String(typed) };
    expect(back4(changedContent(saved, shown, one).ingredients[1].qty!)).toBe(typed);
  }
});
