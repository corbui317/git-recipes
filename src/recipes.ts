import { randomUUID } from 'node:crypto';
import { HttpError, type Ctx, type Route } from './app.ts';
import { storeCover, copyCover, removeCoverFile, dropShoppingFor } from './extras.ts';
import { safeFetch } from './import.ts';
import { compare, merge, apply, type Choices, type MergeResult } from './merge.ts';

export type Ingredient = { id: string; item: string; qty: number | null; unit: string | null; text: string | null };
export type Step = { id: string; text: string };
export type Content = {
  title: string; ingredients: Ingredient[]; steps: Step[];
  prepMinutes: number | null; cookMinutes: number | null; servings: number; notes: string;
};

const bad = (m: string) => new HttpError(400, m);
const minutes = (v: unknown, f: string) => {
  if (v == null) return null;
  if (typeof v !== 'number' || v < 0) throw bad(`${f} must be a non-negative number`);
  return v;
};

// Validates input and gives every Ingredient and Step an id, keeping ids already supplied.
export function normalize(c: any): Content {
  if (!c || typeof c.title !== 'string' || !c.title.trim()) throw bad('title required');
  if (typeof c.servings !== 'number' || !(c.servings > 0)) throw bad('servings must be a positive number');
  const ids = new Set<string>();
  // Ids are the identity Comparison and Merge key on, so each must be a unique string.
  const idOf = (x: any) => {
    if (x.id != null && (typeof x.id !== 'string' || ids.has(x.id))) throw bad('ingredient and step ids must be unique strings');
    const id: string = x.id ?? randomUUID().slice(0, 8);
    ids.add(id);
    return id;
  };
  const ingredients = (c.ingredients ?? []).map((i: any): Ingredient => {
    if (!i || typeof i.item !== 'string' || !i.item.trim()) throw bad('ingredient item required');
    if (i.qty != null && typeof i.qty !== 'number') throw bad('ingredient qty must be a number');
    if ((i.unit != null && typeof i.unit !== 'string') || (i.text != null && typeof i.text !== 'string')) throw bad('ingredient unit and text must be strings');
    return { id: idOf(i), item: i.item, qty: i.qty ?? null, unit: i.qty == null ? null : i.unit ?? null, text: i.qty == null ? i.text ?? null : null };
  });
  const steps = (c.steps ?? []).map((s: any): Step => {
    if (!s || typeof s.text !== 'string' || !s.text.trim()) throw bad('step text required');
    return { id: idOf(s), text: s.text };
  });
  return {
    title: c.title.trim(), ingredients, steps,
    prepMinutes: minutes(c.prepMinutes, 'prepMinutes'), cookMinutes: minutes(c.cookMinutes, 'cookMinutes'),
    servings: c.servings, notes: typeof c.notes === 'string' ? c.notes : '',
  };
}

// Scaling is a view: numbers are multiplied, word amounts stay as written.
const scale = (c: Content, servings: number): Content => ({
  ...c, servings,
  ingredients: c.ingredients.map((i) => (i.qty == null ? i : { ...i, qty: Math.round((i.qty * servings / c.servings) * 100) / 100 })),
});
const scaled = (c: Ctx, content: Content) => {
  const q = c.url.searchParams.get('servings');
  if (q == null) return content;
  if (!(Number(q) > 0)) throw bad('servings must be a positive number');
  return scale(content, Number(q));
};

export const loadRecipe = (c: Ctx, id: string | number) => {
  const r = c.db.prepare('SELECT * FROM recipes WHERE id = ?').get(Number(id)) as any;
  if (!r) throw new HttpError(404, 'recipe not found');
  return r;
};
export const canEdit = (c: Ctx, r: any) =>
  c.user!.role === 'admin' || r.owner_id === c.user!.id ||
  !!c.db.prepare('SELECT 1 FROM contributors WHERE recipe_id = ? AND user_id = ?').get(r.id, c.user!.id);
export const requireOwner = (c: Ctx, r: any) => {
  if (c.user!.role !== 'admin' && r.owner_id !== c.user!.id) throw new HttpError(403, 'only the Owner can do this');
};
export const requireEdit = (c: Ctx, r: any) => {
  if (!canEdit(c, r)) throw new HttpError(403, 'only the Owner or a Contributor can do this');
};

export function saveVersion(
  c: Ctx, recipeId: number, branchId: number | null, content: Content, note: string, parent2: number | null = null, parent1?: number,
) {
  if (typeof note !== 'string' || !note.trim()) throw bad('change note required');
  const head = c.db.prepare('SELECT id, n FROM versions WHERE recipe_id = ? AND branch_id IS ? ORDER BY id DESC LIMIT 1')
    .get(recipeId, branchId) as any;
  return Number(c.db.prepare(
    'INSERT INTO versions (recipe_id, branch_id, n, parent1, parent2, author_id, note, created_at, content) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(recipeId, branchId, (head?.n ?? 0) + 1, parent1 ?? head?.id ?? null, parent2, c.user!.id, note.trim(), new Date().toISOString(), JSON.stringify(content)).lastInsertRowid);
}

// Resolves a branch id from the request (absent means the Main line) and checks it belongs to the recipe.
export const lineOf = (c: Ctx, recipeId: number, raw: unknown, forWrite = false) => {
  if (raw == null || raw === '') return null;
  const b = c.db.prepare('SELECT * FROM branches WHERE id = ? AND recipe_id = ?').get(Number(raw), recipeId) as any;
  if (!b) throw new HttpError(404, 'branch not found');
  if (forWrite && b.merged) throw new HttpError(409, 'branch is already merged');
  return b.id as number;
};

// Runs the shared three-way merge; unresolved Conflicts answer 409 and name each one.
export const finishMerge = (c: Ctx, result: MergeResult, choices: Choices | undefined) => {
  try {
    return apply(result, choices);
  } catch (e: any) {
    if (!e.unresolved) throw e;
    throw new HttpError(409, 'unresolved conflicts', { conflicts: e.unresolved });
  }
};

// What a Fork shows about its Original, or null for a Recipe that is not a Fork.
const forkInfo = (c: Ctx, r: any) => {
  if (!r.original_id && !r.original_deleted) return null;
  if (r.original_deleted) return { originalDeleted: true };
  const orig = loadRecipe(c, r.original_id);
  const pulled = c.db.prepare('SELECT n FROM versions WHERE id = ?').get(r.pulled_version_id) as any;
  return {
    originalDeleted: false, originalId: orig.id,
    originalTitle: (JSON.parse(headVersion(c, orig.id).content) as Content).title,
    versionN: pulled.n,
    newVersions: (c.db.prepare('SELECT COUNT(*) n FROM versions WHERE recipe_id = ? AND branch_id IS NULL AND id > ?').get(orig.id, r.pulled_version_id) as any).n,
  };
};

export const headVersion = (c: Ctx, recipeId: number, branchId: number | null = null) =>
  c.db.prepare('SELECT * FROM versions WHERE recipe_id = ? AND branch_id IS ? ORDER BY id DESC LIMIT 1').get(recipeId, branchId) as any;

const versionOut = (v: any, withContent = true) => ({
  id: v.id, n: v.n, note: v.note, authorName: v.author_name, createdAt: v.created_at, branchId: v.branch_id,
  parents: [v.parent1, v.parent2].filter(Boolean),
  ...(withContent ? { content: JSON.parse(v.content) as Content } : {}),
});
const contentOf = (c: Ctx, recipeId: number, versionId: unknown) => {
  const v = c.db.prepare('SELECT content FROM versions WHERE id = ? AND recipe_id = ?').get(Number(versionId), recipeId) as any;
  if (!v) throw new HttpError(404, 'version not found');
  return JSON.parse(v.content) as Content;
};
const VSEL = 'SELECT v.*, u.name author_name FROM versions v JOIN users u ON u.id = v.author_id';

export const recipeRoutes: Route[] = [
  ['POST', /^\/api\/recipes$/, async (c) => {
    const content = normalize(c.body);
    // An imported Recipe is the importer's own, with its Source address kept.
    const { source, imageUrl } = c.body;
    if (source != null && (typeof source !== 'string' || !/^https?:\/\/\S+$/.test(source))) throw bad('source must be a web address');
    const id = Number(c.db.prepare('INSERT INTO recipes (owner_id, source) VALUES (?, ?)').run(c.user!.id, source ?? null).lastInsertRowid);
    saveVersion(c, id, null, content, source ? `Imported from ${source}` : 'First version');
    if (typeof imageUrl === 'string') {
      // the photo is a nicety: a bad or unreachable one must not lose the Recipe
      try { storeCover(c, id, (await safeFetch(c.net, imageUrl, 5_000_000)).body); } catch {}
    }
    return { id, __status: 201 };
  }],
  ['GET', /^\/api\/recipes$/, (c) => {
    const q = c.url.searchParams;
    const lc = (x: string | null) => (x ?? '').toLowerCase();
    // shortcut: filters in JS over each latest Main line Version, move to SQL (FTS) when the cookbook outgrows a household.
    const mine = new Set((c.db.prepare('SELECT recipe_id FROM favourites WHERE user_id = ?').all(c.user!.id) as any[]).map((f) => f.recipe_id));
    return c.db.prepare('SELECT r.id, r.category_id, r.cover_at, u.name owner_name, k.name category_name FROM recipes r JOIN users u ON u.id = r.owner_id LEFT JOIN categories k ON k.id = r.category_id ORDER BY r.id').all().flatMap((r: any) => {
      const content = JSON.parse(headVersion(c, r.id).content) as Content;
      const tags = (c.db.prepare('SELECT tag FROM tags WHERE recipe_id = ? ORDER BY tag').all(r.id) as any[]).map((t) => t.tag);
      const ing = lc(q.get('ingredient'));
      const text = lc(q.get('q'));
      if (!content.title.toLowerCase().includes(text) && !content.ingredients.some((i) => i.item.toLowerCase().includes(text))) return [];
      if (q.get('favourites') === '1' && !mine.has(r.id)) return [];
      if (ing && !content.ingredients.some((i) => i.item.toLowerCase().includes(ing))) return [];
      if (q.get('category') && String(r.category_id) !== q.get('category')) return [];
      if (q.get('tag') && !tags.includes(q.get('tag')!)) return [];
      const total = content.prepMinutes == null && content.cookMinutes == null ? null : (content.prepMinutes ?? 0) + (content.cookMinutes ?? 0);
      return [{ id: r.id, title: content.title, categoryId: r.category_id, categoryName: r.category_name, tags, ownerName: r.owner_name, totalMinutes: total, coverAt: r.cover_at, favourite: mine.has(r.id) }];
    });
  }],
  ['GET', /^\/api\/recipes\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    const branch = lineOf(c, r.id, c.url.searchParams.get('branch'));
    const v = c.db.prepare(VSEL + ' WHERE v.id = ?').get(headVersion(c, r.id, branch).id) as any;
    return {
      id: r.id, branch, coverAt: r.cover_at, source: r.source,
      favourite: !!c.db.prepare('SELECT 1 FROM favourites WHERE user_id = ? AND recipe_id = ?').get(c.user!.id, r.id),
      branches: c.db.prepare('SELECT id, name, merged FROM branches WHERE recipe_id = ?').all(r.id), ownerId: r.owner_id,
      ownerName: (c.db.prepare('SELECT name FROM users WHERE id = ?').get(r.owner_id) as any).name,
      category: c.db.prepare('SELECT id, name FROM categories WHERE id = ?').get(r.category_id) ?? null,
      tags: (c.db.prepare('SELECT tag FROM tags WHERE recipe_id = ? ORDER BY tag').all(r.id) as any[]).map((t) => t.tag),
      contributors: c.db.prepare('SELECT u.id, u.name FROM contributors k JOIN users u ON u.id = k.user_id WHERE k.recipe_id = ? AND u.removed = 0 ORDER BY u.name').all(r.id),
      fork: forkInfo(c, r), canEdit: canEdit(c, r), canManage: c.user!.role === 'admin' || r.owner_id === c.user!.id, version: versionOut(v, false), content: scaled(c, JSON.parse(v.content)),
    };
  }],
  ['PUT', /^\/api\/recipes\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    const id = saveVersion(c, r.id, lineOf(c, r.id, c.body.branch, true), normalize(c.body.content), c.body.note);
    return { versionId: id };
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/versions$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    return c.db.prepare(VSEL + ' WHERE v.recipe_id = ? AND v.branch_id IS ? ORDER BY v.id DESC').all(r.id, lineOf(c, r.id, c.url.searchParams.get('branch'))).map((v: any) => versionOut(v, false));
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/versions\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    const v = c.db.prepare(VSEL + ' WHERE v.id = ? AND v.recipe_id = ?').get(Number(c.params[1]), r.id);
    if (!v) throw new HttpError(404, 'version not found');
    return { ...versionOut(v), content: scaled(c, JSON.parse((v as any).content)) };
  }],
  ['POST', /^\/api\/recipes\/(\d+)\/restore$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    const id = saveVersion(c, r.id, lineOf(c, r.id, c.body.branch, true), contentOf(c, r.id, c.body.versionId), c.body.note);
    return { versionId: id };
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/compare$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    const q = c.url.searchParams;
    return { changes: compare(contentOf(c, r.id, q.get('from')), contentOf(c, r.id, q.get('to'))) };
  }],
  ['PUT', /^\/api\/recipes\/(\d+)\/contributors\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireOwner(c, r);
    if (!c.db.prepare('SELECT 1 FROM users WHERE id = ? AND removed = 0').get(Number(c.params[1]))) throw new HttpError(404, 'cook not found');
    c.db.prepare('INSERT OR IGNORE INTO contributors (recipe_id, user_id) VALUES (?, ?)').run(r.id, Number(c.params[1]));
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/contributors\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireOwner(c, r);
    c.db.prepare('DELETE FROM contributors WHERE recipe_id = ? AND user_id = ?').run(r.id, Number(c.params[1]));
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireOwner(c, r);
    for (const t of ['versions', 'branches', 'contributors', 'tags', 'favourites', 'cook_log']) c.db.prepare(`DELETE FROM ${t} WHERE recipe_id = ?`).run(r.id);
    dropShoppingFor(c, r.id);
    removeCoverFile(c, r.id);
    c.db.prepare('UPDATE recipes SET original_id = NULL, original_deleted = 1 WHERE original_id = ?').run(r.id);
    c.db.prepare('DELETE FROM recipes WHERE id = ?').run(r.id);
  }],
  ['POST', /^\/api\/recipes\/(\d+)\/branches$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    if (typeof c.body.name !== 'string' || !c.body.name.trim()) throw bad('branch name required');
    const main = headVersion(c, r.id);
    const id = Number(c.db.prepare('INSERT INTO branches (recipe_id, name, base_version_id) VALUES (?, ?, ?)').run(r.id, c.body.name.trim(), main.id).lastInsertRowid);
    saveVersion(c, r.id, id, JSON.parse(main.content), 'Branch started', null, main.id);
    return { id, __status: 201 };
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/branches\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    const id = lineOf(c, r.id, c.params[1], true)!;
    c.db.prepare('DELETE FROM versions WHERE branch_id = ?').run(id);
    c.db.prepare('DELETE FROM branches WHERE id = ?').run(id);
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/branches\/(\d+)\/merge$/, (c) => {
    const { result } = mergeInputs(c);
    return { changes: result.changes, conflicts: result.conflicts };
  }],
  ['POST', /^\/api\/recipes\/(\d+)\/branches\/(\d+)\/merge$/, (c) => {
    const { r, bid, tip, result } = mergeInputs(c);
      const id = saveVersion(c, r.id, null, finishMerge(c, result, c.body.choices), c.body.note, tip);
    c.db.prepare('UPDATE branches SET merged = 1 WHERE id = ?').run(bid);
    return { versionId: id };
  }],
  ['POST', /^\/api\/recipes\/(\d+)\/fork$/, (c) => {
    const orig = loadRecipe(c, c.params[0]);
    const head = headVersion(c, orig.id);
    const id = Number(c.db.prepare('INSERT INTO recipes (owner_id, category_id, original_id, pulled_version_id) VALUES (?,?,?,?)')
      .run(c.user!.id, orig.category_id, orig.id, head.id).lastInsertRowid);
    c.db.prepare('INSERT INTO tags (recipe_id, tag) SELECT ?, tag FROM tags WHERE recipe_id = ?').run(id, orig.id);
    copyCover(c, orig, id);
    saveVersion(c, id, null, JSON.parse(head.content), `Forked from version ${head.n}`);
    return { id, __status: 201 };
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/pull$/, (c) => {
    const { result } = pullInputs(c);
    return { changes: result.changes, conflicts: result.conflicts };
  }],
  ['POST', /^\/api\/recipes\/(\d+)\/pull$/, (c) => {
    const { r, origHead, result } = pullInputs(c);
    const id = saveVersion(c, r.id, null, finishMerge(c, result, c.body.choices), c.body.note, origHead.id);
    c.db.prepare('UPDATE recipes SET pulled_version_id = ? WHERE id = ?').run(origHead.id, r.id);
    return { versionId: id };
  }],
  ['PUT', /^\/api\/recipes\/(\d+)\/labels$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    const { categoryId, tags } = c.body;
    if (categoryId !== undefined) {
      if (categoryId !== null && typeof categoryId !== 'number') throw bad('categoryId must be a number or null');
      if (categoryId !== null && !c.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) throw new HttpError(404, 'category not found');
      c.db.prepare('UPDATE recipes SET category_id = ? WHERE id = ?').run(categoryId, r.id);
    }
    if (tags !== undefined) {
      if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string' || !t.trim())) throw bad('tags must be non-empty strings');
      c.db.prepare('DELETE FROM tags WHERE recipe_id = ?').run(r.id);
      for (const t of tags) c.db.prepare('INSERT OR IGNORE INTO tags (recipe_id, tag) VALUES (?, ?)').run(r.id, t.trim());
    }
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/export$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    const category = c.db.prepare('SELECT name FROM categories WHERE id = ?').get(r.category_id) as any;
    const versions = c.db.prepare(
      'SELECT v.*, u.name author_name, b.name branch_name FROM versions v JOIN users u ON u.id = v.author_id LEFT JOIN branches b ON b.id = v.branch_id WHERE v.recipe_id = ? ORDER BY v.id',
    ).all(r.id).map((v: any) => ({
      id: v.id, n: v.n, branch: v.branch_name, parents: [v.parent1, v.parent2].filter(Boolean),
      note: v.note, author: v.author_name, createdAt: v.created_at, content: JSON.parse(v.content),
    }));
    const body = {
      title: (versions.filter((v: any) => !v.branch).at(-1) as any).content.title, category: category?.name ?? null,
      tags: (c.db.prepare('SELECT tag FROM tags WHERE recipe_id = ? ORDER BY tag').all(r.id) as any[]).map((t) => t.tag),
      source: r.source, versions,
      cookLog: c.db.prepare('SELECT e.version_id versionId, u.name cook, e.date, e.note FROM cook_log e JOIN users u ON u.id = e.user_id WHERE e.recipe_id = ? ORDER BY e.id').all(r.id),
    };
    return new Response(JSON.stringify(body, null, 2), {
      headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="recipe-${r.id}.json"` },
    });
  }],
];

function mergeInputs(c: Ctx) {
  const r = loadRecipe(c, c.params[0]);
  requireEdit(c, r);
  const bid = lineOf(c, r.id, c.params[1], true)!;
  const b = c.db.prepare('SELECT base_version_id FROM branches WHERE id = ?').get(bid) as any;
  const tipV = headVersion(c, r.id, bid);
  const main = JSON.parse(headVersion(c, r.id).content) as Content;
  const base = contentOf(c, r.id, b.base_version_id);
  return { r, bid, tip: tipV.id as number, result: merge(base, main, JSON.parse(tipV.content)) };
}

// Changes flow only Original -> Fork: base is the Original Version the Fork is caught up to.
function pullInputs(c: Ctx) {
  const r = loadRecipe(c, c.params[0]);
  requireEdit(c, r);
  if (!r.original_id) throw new HttpError(409, r.original_deleted ? 'original deleted' : 'not a fork');
  const origHead = headVersion(c, r.original_id);
  if (origHead.id === r.pulled_version_id) throw new HttpError(409, 'nothing new to pull');
  const base = contentOf(c, r.original_id, r.pulled_version_id);
  return { r, origHead, result: merge(base, JSON.parse(headVersion(c, r.id).content), JSON.parse(origHead.content)) };
}
