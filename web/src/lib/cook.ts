// What Cook mode does with ticks and the current Step, what it keeps on the device, and what a change made while cooking saves.
import { ingRow, stepRow, toIngredient, type IngRow, type StepRow } from './recipeForm';
import type { Content, Ingredient, Step } from './types';

export type Draft = { ings: IngRow[]; steps: StepRow[] };
// ticks holds Ingredient and Step ids; current is a Step id (null when there are no Steps).
export type Marks = { ticks: string[]; current: string | null };

const at = (steps: Step[], current: string | null) => Math.max(0, steps.findIndex((s) => s.id === current));
const ticked = (ticks: string[], id: string, on: boolean) => [...ticks.filter((t) => t !== id), ...(on ? [id] : [])];

// Next ticks the Step it leaves; done once that was the last one.
export function next(steps: Step[], m: Marks): Marks & { done: boolean } {
  const n = at(steps, m.current);
  return { ticks: m.current ? ticked(m.ticks, m.current, true) : m.ticks, current: steps[n + 1]?.id ?? m.current, done: n >= steps.length - 1 };
}
export const back = (steps: Step[], m: Marks): Marks => ({ ...m, current: steps[at(steps, m.current) - 1]?.id ?? m.current });
// Ticking by hand. A ticked Step moves the highlight to the next unticked one after it, else the first one left.
export function tick(steps: Step[], m: Marks, id: string, on: boolean): Marks {
  const ticks = ticked(m.ticks, id, on), n = steps.findIndex((s) => s.id === id);
  const left = (s: Step) => !ticks.includes(s.id);
  const to = on && n >= 0 ? steps.slice(n + 1).find(left) ?? steps.find(left) : undefined;
  return { ticks, current: to?.id ?? m.current };
}

// The current Step after a save: itself, or if it was removed the one now in its position (the last one if that is gone).
export const keptStep = (was: Step[], now: Step[], current: string | null) =>
  (now.find((s) => s.id === current) ?? now[Math.min(at(was, current), now.length - 1)])?.id ?? null;

// Where a change may be saved. `mine`: already saved during this cook. The first is preselected.
export type Kind = 'same' | 'branch' | 'fork';
export function saveKinds(o: { mine: boolean; canEdit: boolean; onBranch: boolean; merged: boolean }): Kind[] {
  if (!o.canEdit || o.merged) return ['fork'];
  if (o.mine) return ['same'];
  return [o.onBranch ? 'same' : 'branch', 'fork'];
}

// The place kept on the device, one per Cook, Recipe and line.
export type Place = Marks & { versionId: number; servings: number; draft: Draft | null; mine: boolean };
const HOURS_12 = 12 * 3600e3;
export const placeKey = (cookId: number, recipeId: number | string, branch: number | null) => `cook:${cookId}:${recipeId}:${branch ?? 'main'}`;

type Store = () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const device: Store = () => localStorage;
// Storage may be missing or blocked: Cook mode then works without keeping the place.
export function savePlace(key: string, p: Place, now = Date.now(), store = device) {
  try { store().setItem(key, JSON.stringify({ ...p, at: now })); } catch { /* not kept */ }
}
export function clearPlace(key: string, store = device) {
  try { store().removeItem(key); } catch { /* nothing kept */ }
}
const rowsOk = (rows: any, fields: string[]) => Array.isArray(rows) && rows.every((r) => r && fields.every((f) => typeof r[f] === 'string'));
export function loadPlace(key: string, now = Date.now(), store = device): Place | null {
  let p: any;
  try { p = JSON.parse(store().getItem(key) ?? 'null'); } catch { p = 0; }
  if (p === null) return null;
  const ok = p && Number.isInteger(p.versionId) && p.servings > 0 && Array.isArray(p.ticks) && typeof p.at === 'number' && now - p.at <= HOURS_12
    && (p.draft === null || (rowsOk(p.draft?.ings, ['id', 'amt', 'unit', 'item']) && rowsOk(p.draft?.steps, ['id', 'text'])));
  if (!ok) { clearPlace(key, store); return null; }
  return { versionId: p.versionId, servings: p.servings, ticks: p.ticks, current: p.current ?? null, draft: p.draft, mine: !!p.mine };
}

// The editor rows for cooking: amounts read as scaled, and an untouched one keeps its exact stored number.
export function draftOf(saved: Content, shown: Content): Draft {
  const exact = new Map(saved.ingredients.map((i) => [i.id, i.qty]));
  return {
    ings: shown.ingredients.map((i) => {
      const row = ingRow(i), qty = exact.get(i.id);
      return qty != null ? { ...row, kept: { amt: row.amt, qty } } : row;
    }),
    steps: shown.steps.map(stepRow),
  };
}

const same = (a: object, b: object | undefined) => JSON.stringify(a) === JSON.stringify(b);
// What saving the draft would store: the saved Version at its own Servings, with only the touched lines rebuilt.
export function changedContent(saved: Content, shown: Content, draft: Draft): Content {
  const was = draftOf(saved, shown), factor = shown.servings / saved.servings;
  const lines = <R extends { id: string }, T extends { id: string }>(rows: R[], before: R[], stored: T[], build: (r: R) => T) =>
    rows.map((r) => (same(r, before.find((b) => b.id === r.id)) ? stored.find((s) => s.id === r.id)! : build(r)));
  return {
    ...saved,
    ingredients: lines<IngRow, Ingredient>(draft.ings, was.ings, saved.ingredients, (r) => toIngredient(r, factor)).filter((i) => i.item),
    steps: lines<StepRow, Step>(draft.steps, was.steps, saved.steps, (s) => ({ id: s.id, text: s.text.trim() })).filter((s) => s.text),
  };
}
export const hasChanges = (saved: Content, shown: Content, draft: Draft) => !same(changedContent(saved, shown, draft), saved);
