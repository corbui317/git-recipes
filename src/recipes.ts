import { randomUUID } from 'node:crypto';
import type { Ctx, Route } from './app.ts';
import { HttpError, LIMIT, bad, text } from './http.ts';
import { tx } from './db.ts';
import * as history from './history.ts';
import { storeCover, copyCover, removeCoverFile } from './cover.ts';
import { tidyShopping } from './shopping.ts';
import { favouriteIds, isFavourite } from './favourites.ts';
import { safeFetch } from './import.ts';
import { compare } from './merge.ts';
import * as integrate from './integrate.ts';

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

// What a Fork shows about its Original, or null for a Recipe that is not a Fork.
const forkInfo = (c: Ctx, r: any) => {
  if (!r.original_id && !r.original_deleted) return null;
  if (r.original_deleted) return { originalDeleted: true };
  const orig = loadRecipe(c, r.original_id);
  return {
    originalDeleted: false, originalId: orig.id,
    originalTitle: history.head(c.db, orig.id).content.title,
    versionN: history.get(c.db, orig.id, r.pulled_version_id).n,
    newVersions: history.countMainAfter(c.db, orig.id, r.pulled_version_id),
  };
};

const versionOut = (v: history.Version, withContent = true) => ({
  id: v.id, n: v.n, note: v.note, authorName: v.authorName, createdAt: v.createdAt, branchId: v.branchId, parents: v.parents,
  ...(withContent ? { content: v.content } : {}),
});

export const recipeRoutes: Route[] = [
  ['POST', /^\/api\/recipes$/, async (c) => {
    const content = normalize(c.body);
    // An imported Recipe is the importer's own, with its Source address kept.
    const { source, imageUrl } = c.body;
    if (source != null && (typeof source !== 'string' || !/^https?:\/\/\S+$/.test(source))) throw bad('source must be a web address');
    const id = tx(c.db, () => {
      const id = Number(c.db.prepare('INSERT INTO recipes (owner_id, source) VALUES (?, ?)').run(c.user!.id, source ?? null).lastInsertRowid);
      history.save(c.db, { recipeId: id, branchId: null, content, note: source ? `Imported from ${source}`.slice(0, LIMIT.change) : 'First version', authorId: c.user!.id });
      return id;
    });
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
    const mine = favouriteIds(c.db, c.user!.id);
    return c.db.prepare('SELECT r.id, r.category_id, r.cover_at, u.name owner_name, k.name category_name FROM recipes r JOIN users u ON u.id = r.owner_id LEFT JOIN categories k ON k.id = r.category_id ORDER BY r.id').all().flatMap((r: any) => {
      const content = history.head(c.db, r.id).content;
      const tags = (c.db.prepare('SELECT tag FROM tags WHERE recipe_id = ? ORDER BY tag').all(r.id) as any[]).map((t) => t.tag);
      const ing = lc(q.get('ingredient'));
      const text = lc(q.get('q'));
      if (![content.title, r.category_name, ...tags, ...content.ingredients.map((i) => i.item)].some((x) => lc(x).includes(text))) return [];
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
    const branch = history.line(c.db, r.id, c.url.searchParams.get('branch'));
    const v = history.head(c.db, r.id, branch);
    return {
      id: r.id, branch, coverAt: r.cover_at, source: r.source,
      favourite: isFavourite(c.db, c.user!.id, r.id),
      branches: history.branches(c.db, r.id), ownerId: r.owner_id,
      ownerName: (c.db.prepare('SELECT name FROM users WHERE id = ?').get(r.owner_id) as any).name,
      category: c.db.prepare('SELECT id, name FROM categories WHERE id = ?').get(r.category_id) ?? null,
      tags: (c.db.prepare('SELECT tag FROM tags WHERE recipe_id = ? ORDER BY tag').all(r.id) as any[]).map((t) => t.tag),
      contributors: c.db.prepare('SELECT u.id, u.name FROM contributors k JOIN users u ON u.id = k.user_id WHERE k.recipe_id = ? AND u.removed = 0 ORDER BY u.name').all(r.id),
      fork: forkInfo(c, r), canEdit: canEdit(c, r), canManage: c.user!.role === 'admin' || r.owner_id === c.user!.id, version: versionOut(v, false), content: scaled(c, v.content),
    };
  }],
  ['PUT', /^\/api\/recipes\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    const branchId = history.line(c.db, r.id, c.body.branch, true);
    return { versionId: history.save(c.db, { recipeId: r.id, branchId, content: normalize(c.body.content), note: c.body.note, authorId: c.user!.id }) };
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/versions$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    return history.list(c.db, r.id, history.line(c.db, r.id, c.url.searchParams.get('branch'))).map((v) => versionOut(v, false));
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/tree$/, (c) => {
    const r = loadRecipe(c, c.params[0]), p = c.url.searchParams;
    const num = (k: string) => { const v = p.get(k); if (!v) return null; if (!/^\d+$/.test(v)) throw bad(`${k} must be a whole number`); return Number(v); };
    return history.tree(c.db, r.id, num('before'), Math.min(Math.max(num('limit') ?? 50, 1), 50));
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/versions\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    const v = history.get(c.db, r.id, c.params[1]);
    return { ...versionOut(v), content: scaled(c, v.content) };
  }],
  ['POST', /^\/api\/recipes\/(\d+)\/restore$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    const branchId = history.line(c.db, r.id, c.body.branch, true);
    const content = history.get(c.db, r.id, c.body.versionId).content;
    return { versionId: history.save(c.db, { recipeId: r.id, branchId, content, note: c.body.note, authorId: c.user!.id }) };
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/compare$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    const q = c.url.searchParams;
    return { changes: compare(history.get(c.db, r.id, q.get('from')).content, history.get(c.db, r.id, q.get('to')).content) };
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
    removeCoverFile(c, r.id);
    c.db.prepare('UPDATE recipes SET original_id = NULL, original_deleted = 1 WHERE original_id = ?').run(r.id);
    c.db.prepare('DELETE FROM recipes WHERE id = ?').run(r.id); // foreign keys cascade to every per-Recipe table
    tidyShopping(c.db);
  }],
  ['POST', /^\/api\/recipes\/(\d+)\/branches$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    const id = history.startBranch(c.db, r.id, c.body.name, c.user!.id);
    return { id, __status: 201 };
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/branches\/(\d+)$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    history.dropBranch(c.db, r.id, c.params[1]); // cascades to its Versions and whatever pointed at them
    tidyShopping(c.db);
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/branches\/(\d+)\/merge$/, (c) => integrate.preview(branchIncoming(c))],
  ['POST', /^\/api\/recipes\/(\d+)\/branches\/(\d+)\/merge$/, (c) => integrate.commit(c.db, branchIncoming(c), c.user!.id, c.body.choices, c.body.note)],
  ['POST', /^\/api\/recipes\/(\d+)\/fork$/, (c) => {
    const orig = loadRecipe(c, c.params[0]);
    const head = history.head(c.db, orig.id);
    const id = tx(c.db, () => {
      const id = Number(c.db.prepare('INSERT INTO recipes (owner_id, category_id, original_id, pulled_version_id) VALUES (?,?,?,?)')
        .run(c.user!.id, orig.category_id, orig.id, head.id).lastInsertRowid);
      c.db.prepare('INSERT INTO tags (recipe_id, tag) SELECT ?, tag FROM tags WHERE recipe_id = ?').run(id, orig.id);
      copyCover(c, orig, id);
      history.save(c.db, { recipeId: id, branchId: null, content: head.content, note: `Forked from version ${head.n}`, authorId: c.user!.id });
      return id;
    });
    return { id, __status: 201 };
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/pull$/, (c) => integrate.preview(pullIncoming(c))],
  ['POST', /^\/api\/recipes\/(\d+)\/pull$/, (c) => integrate.commit(c.db, pullIncoming(c), c.user!.id, c.body.choices, c.body.note)],
  ['PUT', /^\/api\/recipes\/(\d+)\/labels$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    const { categoryId, tags } = c.body;
    if (tags !== undefined && (!Array.isArray(tags) || tags.length > LIMIT.tags || tags.some((t) => typeof t !== 'string' || !t.trim() || t.trim().length > LIMIT.tag)))
      throw bad(`tags must be non-empty strings of at most ${LIMIT.tag} characters, ${LIMIT.tags} at most`);
    tx(c.db, () => {
    if (categoryId !== undefined) {
      if (categoryId !== null && typeof categoryId !== 'number') throw bad('categoryId must be a number or null');
      if (categoryId !== null && !c.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) throw new HttpError(404, 'category not found');
      c.db.prepare('UPDATE recipes SET category_id = ? WHERE id = ?').run(categoryId, r.id);
    }
    if (tags !== undefined) {
      c.db.prepare('DELETE FROM tags WHERE recipe_id = ?').run(r.id);
      for (const t of tags) c.db.prepare('INSERT OR IGNORE INTO tags (recipe_id, tag) VALUES (?, ?)').run(r.id, t.trim());
    }
    });
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/export$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    const category = c.db.prepare('SELECT name FROM categories WHERE id = ?').get(r.category_id) as any;
    const versions = history.all(c.db, r.id).map((v) => ({
      id: v.id, n: v.n, branch: v.branchName, parents: v.parents,
      note: v.note, author: v.authorName, createdAt: v.createdAt, content: v.content,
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

function branchIncoming(c: Ctx) {
  const r = loadRecipe(c, c.params[0]);
  requireEdit(c, r);
  return integrate.fromBranch(c.db, r.id, c.params[1]);
}
function pullIncoming(c: Ctx) {
  const r = loadRecipe(c, c.params[0]);
  requireEdit(c, r);
  return integrate.fromOriginal(c.db, r);
}
