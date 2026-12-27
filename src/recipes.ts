import type { DatabaseSync } from 'node:sqlite';
import type { Ctx, Route } from './app.ts';
import { HttpError, LIMIT, bad, text, wholeNumber } from './http.ts';
import { openRecipe, canEdit, canManage } from './access.ts';
import { normalize, scaled } from './content.ts';
import { tx } from './db.ts';
import * as history from './history.ts';
import { storeCover, copyCover, removeCoverFile } from './cover.ts';
import { tidyShopping } from './shopping.ts';
import { favouriteIds, isFavourite } from './favourites.ts';
import { safeFetch } from './import.ts';
import { compare } from './merge.ts';
import * as integrate from './integrate.ts';

const tagsOf = (db: DatabaseSync, recipeId: number) =>
  (db.prepare('SELECT tag FROM tags WHERE recipe_id = ? ORDER BY tag').all(recipeId) as any[]).map((t) => t.tag as string);

// What a Fork shows about its Original, or null for a Recipe that is not a Fork.
const forkInfo = (c: Ctx, r: any) => {
  if (!r.original_id && !r.original_deleted) return null;
  if (r.original_deleted) return { originalDeleted: true };
  const orig = openRecipe(c, 'see', r.original_id);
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
  }, { token: { area: 'recipes', level: 'change' } }],
  ['GET', /^\/api\/recipes$/, (c) => {
    const q = c.url.searchParams;
    const lc = (x: string | null) => (x ?? '').toLowerCase();
    // shortcut: filters in JS over each latest Main line Version, move to SQL (FTS) when the cookbook outgrows a household.
    const mine = favouriteIds(c.db, c.user!.id);
    return c.db.prepare('SELECT r.id, r.category_id, r.cover_at, u.name owner_name, k.name category_name FROM recipes r JOIN users u ON u.id = r.owner_id LEFT JOIN categories k ON k.id = r.category_id ORDER BY r.id').all().flatMap((r: any) => {
      const content = history.head(c.db, r.id).content;
      const tags = tagsOf(c.db, r.id);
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
  }, { token: [{ area: 'recipes', level: 'see' }, { area: 'favourites', level: 'see', when: (u) => u.searchParams.get('favourites') === '1' }] }],
  ['GET', /^\/api\/recipes\/(\d+)$/, (c) => {
    const r = openRecipe(c, 'see');
    const branch = history.line(c.db, r.id, c.url.searchParams.get('branch'));
    const v = history.head(c.db, r.id, branch);
    return {
      id: r.id, branch, coverAt: r.cover_at, source: r.source,
      ...(c.token ? {} : { shareToken: r.share_token }), // an API token never learns a link that would outlive it
      favourite: isFavourite(c.db, c.user!.id, r.id),
      branches: history.branches(c.db, r.id), ownerId: r.owner_id,
      ownerName: (c.db.prepare('SELECT name FROM users WHERE id = ?').get(r.owner_id) as any).name,
      category: c.db.prepare('SELECT id, name FROM categories WHERE id = ?').get(r.category_id) ?? null,
      tags: tagsOf(c.db, r.id),
      contributors: c.db.prepare('SELECT u.id, u.name FROM contributors k JOIN users u ON u.id = k.user_id WHERE k.recipe_id = ? AND u.removed = 0 ORDER BY u.name').all(r.id),
      fork: forkInfo(c, r), canEdit: canEdit(c, r), canManage: canManage(c, r), version: versionOut(v, false), content: scaled(c, v.content),
    };
  }, { token: { area: 'recipes', level: 'see' } }],
  ['PUT', /^\/api\/recipes\/(\d+)$/, (c) => {
    const r = openRecipe(c, 'edit');
    const branchId = history.line(c.db, r.id, c.body.branch, true);
    return { versionId: history.save(c.db, { recipeId: r.id, branchId, content: normalize(c.body.content), note: c.body.note, authorId: c.user!.id, baseVersionId: c.body.baseVersionId }) };
  }, { token: { area: 'recipes', level: 'change' } }],
  ['GET', /^\/api\/recipes\/(\d+)\/versions$/, (c) => {
    const r = openRecipe(c, 'see');
    return history.list(c.db, r.id, history.line(c.db, r.id, c.url.searchParams.get('branch'))).map((v) => versionOut(v, false));
  }, { token: { area: 'recipes', level: 'see' } }],
  ['GET', /^\/api\/recipes\/(\d+)\/tree$/, (c) => {
    const r = openRecipe(c, 'see'), p = c.url.searchParams;
    return history.tree(c.db, r.id, wholeNumber(p, 'before'), Math.min(Math.max(wholeNumber(p, 'limit') ?? 50, 1), 50));
  }, { token: { area: 'recipes', level: 'see' } }],
  ['GET', /^\/api\/recipes\/(\d+)\/versions\/(\d+)$/, (c) => {
    const r = openRecipe(c, 'see');
    const v = history.get(c.db, r.id, c.params[1]);
    return { ...versionOut(v), content: scaled(c, v.content) };
  }, { token: { area: 'recipes', level: 'see' } }],
  ['POST', /^\/api\/recipes\/(\d+)\/restore$/, (c) => {
    const r = openRecipe(c, 'edit');
    const branchId = history.line(c.db, r.id, c.body.branch, true);
    const content = history.get(c.db, r.id, c.body.versionId).content;
    return { versionId: history.save(c.db, { recipeId: r.id, branchId, content, note: c.body.note, authorId: c.user!.id }) };
  }, { token: { area: 'recipes', level: 'change' } }],
  ['GET', /^\/api\/recipes\/(\d+)\/compare$/, (c) => {
    const r = openRecipe(c, 'see');
    const q = c.url.searchParams;
    return { changes: compare(history.get(c.db, r.id, q.get('from')).content, history.get(c.db, r.id, q.get('to')).content) };
  }, { token: { area: 'recipes', level: 'see' } }],
  ['PUT', /^\/api\/recipes\/(\d+)\/contributors\/(\d+)$/, (c) => {
    const r = openRecipe(c, 'manage');
    if (!c.db.prepare('SELECT 1 FROM users WHERE id = ? AND removed = 0').get(Number(c.params[1]))) throw new HttpError(404, 'cook not found');
    c.db.prepare('INSERT OR IGNORE INTO contributors (recipe_id, user_id) VALUES (?, ?)').run(r.id, Number(c.params[1]));
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/contributors\/(\d+)$/, (c) => {
    const r = openRecipe(c, 'manage');
    c.db.prepare('DELETE FROM contributors WHERE recipe_id = ? AND user_id = ?').run(r.id, Number(c.params[1]));
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)$/, (c) => {
    const r = openRecipe(c, 'manage');
    removeCoverFile(c, r.id);
    c.db.prepare('UPDATE recipes SET original_id = NULL, original_deleted = 1 WHERE original_id = ?').run(r.id);
    c.db.prepare('DELETE FROM recipes WHERE id = ?').run(r.id); // foreign keys cascade to every per-Recipe table
    tidyShopping(c.db);
  }],
  ['POST', /^\/api\/recipes\/(\d+)\/branches$/, (c) => {
    const r = openRecipe(c, 'edit');
    const change = changeOf(c.body);
    const id = history.startBranch(c.db, r.id, c.body.name, c.user!.id, c.body.versionId, change);
    return { id, ...(change ? { versionId: history.head(c.db, r.id, id).id } : {}), __status: 201 };
  }, { token: { area: 'recipes', level: 'change' } }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/branches\/(\d+)$/, (c) => {
    const r = openRecipe(c, 'edit');
    history.dropBranch(c.db, r.id, c.params[1]); // cascades to its Versions and whatever pointed at them
    tidyShopping(c.db);
  }],
  ['GET', /^\/api\/recipes\/(\d+)\/branches\/(\d+)\/merge$/, (c) => integrate.preview(branchIncoming(c)), { token: { area: 'recipes', level: 'see' } }],
  ['POST', /^\/api\/recipes\/(\d+)\/branches\/(\d+)\/merge$/, (c) => integrate.commit(c.db, branchIncoming(c), c.user!.id, c.body.choices, c.body.note), { token: { area: 'recipes', level: 'change' } }],
  ['POST', /^\/api\/recipes\/(\d+)\/fork$/, (c) => {
    const orig = openRecipe(c, 'see');
    const change = changeOf(c.body);
    const from = c.body.versionId == null ? history.head(c.db, orig.id) : history.get(c.db, orig.id, c.body.versionId);
    // A Branch's Version counts as caught up to where the Branch left the Main line, so a Pull compares from there.
    const caughtUp = from.branchId === null ? from.id : history.branchBase(c.db, from.branchId);
    let tip = 0;
    const id = tx(c.db, () => {
      const id = Number(c.db.prepare('INSERT INTO recipes (owner_id, category_id, original_id, pulled_version_id) VALUES (?,?,?,?)')
        .run(c.user!.id, orig.category_id, orig.id, caughtUp).lastInsertRowid);
      c.db.prepare('INSERT INTO tags (recipe_id, tag) SELECT ?, tag FROM tags WHERE recipe_id = ?').run(id, orig.id);
      copyCover(c, orig, id);
      tip = history.save(c.db, { recipeId: id, branchId: null, content: from.content, note: `Forked from version ${from.n}${from.branchName ? ` of branch ${from.branchName}` : ''}`, authorId: c.user!.id });
      if (change) tip = history.save(c.db, { recipeId: id, branchId: null, ...change, authorId: c.user!.id });
      return id;
    });
    return { id, ...(change ? { versionId: tip } : {}), __status: 201 };
  }, { token: { area: 'recipes', level: 'change' } }],
  ['GET', /^\/api\/recipes\/(\d+)\/pull$/, (c) => integrate.preview(pullIncoming(c)), { token: { area: 'recipes', level: 'see' } }],
  ['POST', /^\/api\/recipes\/(\d+)\/pull$/, (c) => integrate.commit(c.db, pullIncoming(c), c.user!.id, c.body.choices, c.body.note), { token: { area: 'recipes', level: 'change' } }],
  ['PUT', /^\/api\/recipes\/(\d+)\/labels$/, (c) => {
    const r = openRecipe(c, 'edit');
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
  }, { token: { area: 'recipes', level: 'change' } }],
  ['GET', /^\/api\/recipes\/(\d+)\/export$/, (c) => {
    const r = openRecipe(c, 'see');
    const category = c.db.prepare('SELECT name FROM categories WHERE id = ?').get(r.category_id) as any;
    const versions = history.all(c.db, r.id).map((v) => ({
      id: v.id, n: v.n, branch: v.branchName, parents: v.parents,
      note: v.note, author: v.authorName, createdAt: v.createdAt, content: v.content,
    }));
    const body = {
      title: (versions.filter((v: any) => !v.branch).at(-1) as any).content.title, category: category?.name ?? null,
      tags: tagsOf(c.db, r.id),
      source: r.source, versions,
      cookLog: c.db.prepare('SELECT e.version_id versionId, u.name cook, e.date, e.note FROM cook_log e JOIN users u ON u.id = e.user_id WHERE e.recipe_id = ? ORDER BY e.id').all(r.id),
    };
    return new Response(JSON.stringify(body, null, 2), {
      headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="recipe-${r.id}.json"` },
    });
  }, { token: { area: 'recipes', level: 'see' } }],
];

// The changes a Fork or new Branch can be saved with. Checked before anything is written (a Fork also copies a photo file).
function changeOf({ versionId, content, note }: any) {
  if (content === undefined) return undefined;
  if (versionId == null) throw bad('content needs versionId');
  return { content: normalize(content), note: text(note, LIMIT.change, 'change note') };
}

function branchIncoming(c: Ctx) {
  const r = openRecipe(c, 'edit');
  return integrate.fromBranch(c.db, r.id, c.params[1]);
}
function pullIncoming(c: Ctx) {
  const r = openRecipe(c, 'edit');
  return integrate.fromOriginal(c.db, r);
}
