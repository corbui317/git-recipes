// The shape of a Recipe's contents: its type, its checks and its scaling.
import { randomUUID } from 'node:crypto';
import type { Ctx } from './app.ts';
import { LIMIT, bad, text } from './http.ts';

export type Ingredient = { id: string; item: string; qty: number | null; unit: string | null; text: string | null };
export type Step = { id: string; text: string };
export type Content = {
  title: string; ingredients: Ingredient[]; steps: Step[];
  prepMinutes: number | null; cookMinutes: number | null; servings: number; notes: string;
};

const minutes = (v: unknown, f: string) => {
  if (v == null) return null;
  if (typeof v !== 'number' || v < 0) throw bad(`${f} must be a non-negative number`);
  return v;
};

// Validates input and gives every Ingredient and Step an id, keeping ids already supplied.
export function normalize(c: any): Content {
  if (!c) throw bad('title required');
  const title = text(c.title, LIMIT.title, 'title');
  if ((c.ingredients?.length ?? 0) > LIMIT.lines || (c.steps?.length ?? 0) > LIMIT.lines) throw bad(`at most ${LIMIT.lines} ingredients and ${LIMIT.lines} steps`);
  if (typeof (c.notes ?? '') !== 'string' || (c.notes ?? '').length > LIMIT.notes) throw bad(`notes must be at most ${LIMIT.notes} characters`);
  if (typeof c.servings !== 'number' || !(c.servings > 0)) throw bad('servings must be a positive number');
  const ids = new Set<string>();
  // Ids are the identity Comparison and Merge key on, so each must be a unique string.
  const idOf = (x: any) => {
    // Ids end up in HTML attributes, so only plain characters are allowed.
    if (x.id != null && (typeof x.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(x.id) || ids.has(x.id))) throw bad('ingredient and step ids must be unique strings of letters, digits, - or _');
    const id: string = x.id ?? randomUUID().slice(0, 8);
    ids.add(id);
    return id;
  };
  const ingredients = (c.ingredients ?? []).map((i: any): Ingredient => {
    if (!i) throw bad('ingredient item required');
    text(i.item, LIMIT.item, 'ingredient item');
    if (i.qty != null && typeof i.qty !== 'number') throw bad('ingredient qty must be a number');
    if ((i.unit != null && typeof i.unit !== 'string') || (i.text != null && typeof i.text !== 'string')) throw bad('ingredient unit and text must be strings');
    if ((i.unit?.length ?? 0) > LIMIT.item || (i.text?.length ?? 0) > LIMIT.item) throw bad(`ingredient unit and text must be at most ${LIMIT.item} characters`);
    return { id: idOf(i), item: i.item, qty: i.qty ?? null, unit: i.qty == null ? null : i.unit ?? null, text: i.qty == null ? i.text ?? null : null };
  });
  const steps = (c.steps ?? []).map((s: any): Step => {
    if (!s) throw bad('step text required');
    text(s.text, LIMIT.step, 'step text');
    return { id: idOf(s), text: s.text };
  });
  return {
    title, ingredients, steps,
    prepMinutes: minutes(c.prepMinutes, 'prepMinutes'), cookMinutes: minutes(c.cookMinutes, 'cookMinutes'),
    servings: c.servings, notes: typeof c.notes === 'string' ? c.notes : '',
  };
}

// Scaling is a view: numbers are multiplied, word amounts stay as written.
const scale = (c: Content, servings: number): Content => ({
  ...c, servings,
  ingredients: c.ingredients.map((i) => (i.qty == null ? i : { ...i, qty: Math.round((i.qty * servings / c.servings) * 100) / 100 })),
});
export const scaled = (c: Ctx, content: Content) => {
  const q = c.url.searchParams.get('servings');
  if (q == null) return content;
  if (!(Number(q) > 0)) throw bad('servings must be a positive number');
  return scale(content, Number(q));
};
