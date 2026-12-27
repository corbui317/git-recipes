import { expect, test } from 'vitest';
import { fileName, mailto, recipeText } from './share';

const c = { title: 'Mac & cheese', servings: 2, prepMinutes: 5, cookMinutes: 10, notes: 'Eat hot', ingredients: [{ id: 'a', item: 'pasta', qty: 200, unit: 'g' }, { id: 'b', item: 'salt' }], steps: [{ id: 'c', text: 'Boil' }, { id: 'd', text: 'Mix' }] };

test('recipeText lists the whole Recipe, then the link', () => {
  expect(recipeText(c, 'http://x/1')).toBe('Mac & cheese\n\nPrep 5 min · Cook 10 min · Serves 2\n\nIngredients\n- 200 g pasta\n- salt\n\nSteps\n1. Boil\n2. Mix\n\nNotes\nEat hot\n\nhttp://x/1');
  expect(recipeText({ ...c, notes: '' })).toMatch(/2\. Mix$/);
});
test('mailto escapes the title and puts the link first', () => {
  const u = mailto(c, 'http://x/#/1');
  expect(u).toContain('subject=Mac%20%26%20cheese&body=http%3A%2F%2Fx%2F%23%2F1%0D%0A%0D%0AMac');
  expect(new URL(u).searchParams.get('body')).toContain('1. Boil\r\n2. Mix');
});
test('fileName keeps letters of any language and never comes out empty', () => {
  expect(fileName('Crème brûlée!')).toBe('crème-brûlée.json');
  expect(fileName('???')).toBe('recipe.json');
});
