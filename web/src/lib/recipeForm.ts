import { round2 } from './format';
import type { Content, Ingredient, Step } from './types';

// not crypto.randomUUID: browsers only offer it on HTTPS or localhost, and the app is often served over plain http at home
export const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');

// `kept`: the exact stored number behind a shorter or scaled one on screen, used while the box still shows `amt`.
export type IngRow = { id: string; amt: string; unit: string; item: string; kept?: { amt: string; qty: number } };
export type StepRow = { id: string; text: string };

export const ingRow = (i: Partial<Ingredient> = {}): IngRow => {
  const amt = i.qty != null ? String(round2(i.qty)) : i.text ?? '';
  return { id: i.id || newId(), amt, unit: i.unit ?? '', item: i.item ?? '', ...(i.qty != null && amt !== String(i.qty) ? { kept: { amt, qty: i.qty } } : {}) };
};
export const stepRow = (s: Partial<Step> = {}): StepRow => ({ id: s.id || newId(), text: s.text ?? '' });

// A whole number or decimal in Amount is a quantity (the unit goes with it); anything else is free text like "a pinch".
// `factor` is how much the amounts on screen were scaled by: a newly typed number is divided back, to 4 decimals.
export const toIngredient = (r: IngRow, factor = 1): Ingredient => {
  const a = r.amt.trim();
  const qty = a === r.kept?.amt ? r.kept.qty : /^\d+(\.\d+)?$/.test(a) ? (factor === 1 ? Number(a) : Math.round((Number(a) / factor) * 1e4) / 1e4) : null;
  return { id: r.id, item: r.item.trim(), ...(qty != null ? { qty, unit: r.unit.trim() || null } : a ? { text: a } : {}) };
};

export type Fields = { title: string; prep: string; cook: string; servings: string; notes: string };
export const toContent = (f: Fields, ings: IngRow[], steps: StepRow[]): Content => ({
  title: f.title, prepMinutes: f.prep === '' ? null : Number(f.prep), cookMinutes: f.cook === '' ? null : Number(f.cook), servings: Number(f.servings), notes: f.notes,
  ingredients: ings.map((r) => toIngredient(r)).filter((i) => i.item),
  steps: steps.map((s) => ({ id: s.id, text: s.text.trim() })).filter((s) => s.text),
});

export const moveRow = <T,>(rows: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= rows.length || from === to) return rows;
  const out = rows.slice();
  out.splice(to, 0, out.splice(from, 1)[0]);
  return out;
};
