import { expect, test } from 'vitest';
import { layoutTree, type TreeVersion } from './tree';

const v = (id: number, line: number | null, parents: number[]): TreeVersion => ({ id, n: id, note: '', authorName: '', createdAt: '', line, parents });
const newestFirst = (...vs: TreeVersion[]) => vs.reverse();

test('a lane is reused once its Branch has merged', () => {
  const t = layoutTree(newestFirst(v(1, null, []), v(2, 7, [1]), v(3, null, [1, 2]), v(4, 8, [3]), v(5, null, [3, 4])));
  expect([2, 4].map((id) => t.lane.get(id))).toEqual([1, 1]);
  expect([1, 3, 5].map((id) => t.lane.get(id))).toEqual([0, 0, 0]);
  expect(t.lanes).toBe(2);
});

test('two open Branches sit side by side', () => {
  const t = layoutTree(newestFirst(v(1, null, []), v(2, 7, [1]), v(3, 8, [1]), v(4, 7, [2]), v(5, null, [1])));
  expect([2, 4, 3].map((id) => t.lane.get(id))).toEqual([1, 1, 2]);
  expect(t.lanes).toBe(3);
});

test('a parent outside the loaded page runs to the bottom, and a Pull draws no second edge', () => {
  const t = layoutTree(newestFirst(v(5, null, [4, 900]), v(6, 7, [5]), v(7, null, [5])), [5]);
  expect(t.edges.filter((e) => e.to === null).map((e) => e.from)).toEqual([5]);
  expect(t.edges.some((e) => e.from === 5 && e.second)).toBe(false);
  const m = layoutTree([v(9, null, [8, 7])]);
  expect(m.edges.map((e) => [e.to, e.second])).toEqual([[null, false], [null, true]]);
});
