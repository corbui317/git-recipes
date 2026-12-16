import { expect, test } from 'vitest';
import { routePath } from './hash';

test('old hashes become router paths', () => {
  expect(routePath('')).toBe('/');
  expect(routePath('#recipe/5?tab=log')).toBe('/recipe/5?tab=log');
  expect(routePath('#reset=abc')).toBe('/reset/abc');
  expect(routePath('#invite=xyz')).toBe('/?invite=xyz');
  expect(routePath('#oidc_error=nope')).toBe('/?oidc_error=nope');
  expect(routePath('#password')).toBe('/?password');
  expect(routePath('#shopping')).toBe('/shopping');
});
test('router paths are left alone', () => {
  expect(routePath('#/recipe/5')).toBe('/recipe/5');
});
