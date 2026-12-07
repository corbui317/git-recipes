// Pure comparison and three-way merge of recipe content. No database access.
import type { Content } from './recipes.ts';

export type Change = { key: string; kind: 'added' | 'removed' | 'changed'; from?: unknown; to?: unknown };
export type MergeChange = Change & { ours?: unknown; conflict: boolean };
export type MergeResult = { ours: Content; theirs: Content; changes: MergeChange[]; conflicts: string[] };
export type Choices = Record<string, 'ours' | 'theirs'>;

const FIELDS = ['title', 'prepMinutes', 'cookMinutes', 'servings', 'notes'] as const;

// Every comparable item of a recipe under a stable key: field name, ingredient:<id>, step:<id>,
// plus ingredientOrder and stepOrder holding the ids in order.
const flatten = (c: Content) => {
  const m = new Map<string, unknown>();
  for (const f of FIELDS) m.set(f, c[f]);
  for (const i of c.ingredients) m.set('ingredient:' + i.id, i);
  for (const s of c.steps) m.set('step:' + s.id, s);
  m.set('ingredientOrder', c.ingredients.map((i) => i.id));
  m.set('stepOrder', c.steps.map((s) => s.id));
  return m;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// An order changes only when the ids both lists share move relative to each other; adding or removing is not a reorder.
const eq = (key: string, a: unknown, b: unknown) => {
  if (!key.endsWith('Order') || !Array.isArray(a) || !Array.isArray(b)) return same(a, b);
  return same(a.filter((x) => b.includes(x)), b.filter((x) => a.includes(x)));
};

export function compare(a: Content, b: Content): Change[] {
  const fa = flatten(a), fb = flatten(b), out: Change[] = [];
  for (const [key, from] of fa) {
    if (!fb.has(key)) out.push({ key, kind: 'removed', from });
    else if (!eq(key, from, fb.get(key))) out.push({ key, kind: 'changed', from, to: fb.get(key) });
  }
  for (const [key, to] of fb) if (!fa.has(key)) out.push({ key, kind: 'added', to });
  return out;
}

// Incoming changes are base -> theirs; a conflict is an item ours also changed, differently.
export function merge(base: Content, ours: Content, theirs: Content): MergeResult {
  const fo = flatten(ours);
  const changes = compare(base, theirs).flatMap((ch): MergeChange[] => {
    const o = fo.get(ch.key);
    if (eq(ch.key, o, ch.to)) return [];
    return [{ ...ch, ours: o, conflict: !eq(ch.key, o, ch.from) }];
  });
  return { ours, theirs, changes, conflicts: changes.filter((c) => c.conflict).map((c) => c.key) };
}

// Takes theirs for every change unless choices say 'ours'; conflicts must be chosen.
export function apply(r: MergeResult, choices: Choices = {}): Content {
  const unresolved = r.conflicts.filter((k) => !choices[k]);
  if (unresolved.length) throw Object.assign(new Error('unresolved conflicts'), { unresolved });
  const items = flatten(r.ours);
  for (const ch of r.changes) {
    if ((choices[ch.key] ?? 'theirs') === 'ours') continue;
    if (ch.kind === 'removed') items.delete(ch.key);
    else items.set(ch.key, ch.to);
  }
  // Starts from the chosen order, then puts each item it lacks right before the item that followed it on its own side.
  const arrange = (p: string, key: string, ours: { id: string }[], theirs: { id: string }[]) => {
    const out = (items.get(key) as string[]).filter((id) => items.has(p + id));
    for (const side of [theirs, ours]) for (let i = side.length - 1; i >= 0; i--) {
      const x = side[i];
      if (!items.has(p + x.id) || out.includes(x.id)) continue;
      const next = side.slice(i + 1).find((y) => out.includes(y.id));
      out.splice(next ? out.indexOf(next.id) : out.length, 0, x.id);
    }
    return out.map((id) => items.get(p + id));
  };
  return {
    title: items.get('title') as string,
    prepMinutes: items.get('prepMinutes') as number | null,
    cookMinutes: items.get('cookMinutes') as number | null,
    servings: items.get('servings') as number,
    notes: items.get('notes') as string,
    ingredients: arrange('ingredient:', 'ingredientOrder', r.ours.ingredients, r.theirs.ingredients) as Content['ingredients'],
    steps: arrange('step:', 'stepOrder', r.ours.steps, r.theirs.steps) as Content['steps'],
  };
}
