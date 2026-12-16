import type { Content, Ingredient, Step } from './types';

// not crypto.randomUUID: browsers only offer it on HTTPS or localhost, and the app is often served over plain http at home
export const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');

export type IngRow = { id: string; amt: string; unit: string; item: string };
export type StepRow = { id: string; text: string };

export const ingRow = (i: Partial<Ingredient> = {}): IngRow => ({ id: i.id || newId(), amt: String(i.qty ?? i.text ?? ''), unit: i.unit ?? '', item: i.item ?? '' });
export const stepRow = (s: Partial<Step> = {}): StepRow => ({ id: s.id || newId(), text: s.text ?? '' });

// A whole number or decimal in Amount is a quantity (the unit goes with it); anything else is free text like "a pinch".
export const toIngredient = (r: IngRow): Ingredient => {
  const a = r.amt.trim();
  return { id: r.id, item: r.item.trim(), ...(/^\d+(\.\d+)?$/.test(a) ? { qty: Number(a), unit: r.unit.trim() || null } : a ? { text: a } : {}) };
};

export type Fields = { title: string; prep: string; cook: string; servings: string; notes: string };
export const toContent = (f: Fields, ings: IngRow[], steps: StepRow[]): Content => ({
  title: f.title, prepMinutes: f.prep === '' ? null : Number(f.prep), cookMinutes: f.cook === '' ? null : Number(f.cook), servings: Number(f.servings), notes: f.notes,
  ingredients: ings.map(toIngredient).filter((i) => i.item),
  steps: steps.map((s) => ({ id: s.id, text: s.text.trim() })).filter((s) => s.text),
});

export const moveRow = <T,>(rows: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= rows.length || from === to) return rows;
  const out = rows.slice();
  out.splice(to, 0, out.splice(from, 1)[0]);
  return out;
};
