import { expect, test } from 'vitest';
import { fitWidth } from './photo';

test('only wide photos shrink', () => {
  expect(fitWidth(800)).toBe(1);
  expect(fitWidth(3200)).toBe(0.5);
});
