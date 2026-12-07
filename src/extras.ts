import { writeFileSync, readFileSync, unlinkSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError, type Ctx, type Route } from './app.ts';
import { loadRecipe, requireEdit, headVersion, type Content } from './recipes.ts';

const bad = (m: string) => new HttpError(400, m);
const MAX_PHOTO = 5_000_000;

// ---- Cover photo: a file next to the database, outside history ----
const photoPath = (c: Ctx, id: number) => join(c.dataDir, String(id));
const kindOf = (b: Uint8Array) =>
  b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png'
  : String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP' ? 'image/webp' : null;

export function storeCover(c: Ctx, recipeId: number, bytes: Uint8Array) {
  if (bytes.length > MAX_PHOTO) throw new HttpError(413, 'photo is too big');
  const type = kindOf(bytes);
  if (!type) throw bad('photo must be a JPEG, PNG or WebP image');
  writeFileSync(photoPath(c, recipeId), bytes);
  c.db.prepare('UPDATE recipes SET cover = ?, cover_at = ? WHERE id = ?').run(type, Date.now(), recipeId);
}
export const copyCover = (c: Ctx, from: any, toId: number) => {
  if (!from.cover) return;
  copyFileSync(photoPath(c, from.id), photoPath(c, toId));
  c.db.prepare('UPDATE recipes SET cover = ?, cover_at = ? WHERE id = ?').run(from.cover, Date.now(), toId);
};
export const removeCoverFile = (c: Ctx, id: number) => { try { unlinkSync(photoPath(c, id)); } catch {} };

// ---- Shopping list ----
const lineKey = (i: any) => (i.qty == null ? 'text:' + [i.text, i.item].filter(Boolean).join(' ').toLowerCase() : `${i.item.toLowerCase()}|${i.unit ?? ''}`);
const round = (n: number) => Math.round(n * 100) / 100;

// Drops lines nothing contributes to any more (extra items and ticked lines are handled by the caller).
const tidy = (c: Ctx) => {
  c.db.prepare('DELETE FROM shop_lines WHERE extra = 0 AND id NOT IN (SELECT line_id FROM shop_contribs)').run();
};
const dropAdds = (c: Ctx, where: string, ...args: any[]) => {
  const ids = (c.db.prepare(`SELECT id FROM shop_adds WHERE ${where}`).all(...args) as any[]).map((a) => a.id);
  for (const id of ids) {
    c.db.prepare('DELETE FROM shop_contribs WHERE add_id = ?').run(id);
    c.db.prepare('DELETE FROM shop_adds WHERE id = ?').run(id);
  }
  tidy(c);
};
export const dropShoppingFor = (c: Ctx, recipeId: number) => dropAdds(c, 'recipe_id = ?', recipeId);

const shoppingOut = (c: Ctx) => ({
  recipes: (c.db.prepare('SELECT id, recipe_id, servings, version_id FROM shop_adds WHERE user_id = ? ORDER BY id').all(c.user!.id) as any[]).map((a) => ({
    id: a.id, recipeId: a.recipe_id, servings: a.servings,
    title: (JSON.parse((c.db.prepare('SELECT content FROM versions WHERE id = ?').get(a.version_id) as any).content) as Content).title,
  })),
  lines: (c.db.prepare('SELECT l.*, (SELECT SUM(qty) FROM shop_contribs WHERE line_id = l.id) total FROM shop_lines l WHERE user_id = ? ORDER BY extra, item COLLATE NOCASE, id').all(c.user!.id) as any[]).map((l) => ({
    id: l.id, item: l.item, unit: l.unit, qty: l.total == null || l.key.startsWith('text:') ? null : round(l.total), text: l.text, extra: !!l.extra, ticked: !!l.ticked,
  })),
});

const ownLine = (c: Ctx, id: string) => {
  const l = c.db.prepare('SELECT * FROM shop_lines WHERE id = ? AND user_id = ?').get(Number(id), c.user!.id) as any;
  if (!l) throw new HttpError(404, 'line not found');
  return l;
};

// ---- Cook log ----
const logOut = (c: Ctx, recipeId: number) =>
  (c.db.prepare(`SELECT e.*, u.name cook, v.n version_n, b.name branch_name FROM cook_log e JOIN users u ON u.id = e.user_id
    JOIN versions v ON v.id = e.version_id LEFT JOIN branches b ON b.id = v.branch_id WHERE e.recipe_id = ? ORDER BY e.date DESC, e.id DESC`).all(recipeId) as any[]).map((e) => ({
    id: e.id, versionId: e.version_id, versionN: e.version_n, branchName: e.branch_name, cookId: e.user_id, cookName: e.cook,
    date: e.date, note: e.note, canEdit: e.user_id === c.user!.id,
    canDelete: e.user_id === c.user!.id || c.user!.role === 'admin',
  }));
const entry = (c: Ctx) => {
  const r = loadRecipe(c, c.params[0]);
  const e = c.db.prepare('SELECT * FROM cook_log WHERE id = ? AND recipe_id = ?').get(Number(c.params[1]), r.id) as any;
  if (!e) throw new HttpError(404, 'entry not found');
  return { r, e };
};
const dateOf = (v: unknown) => {
  if (v == null) return new Date().toISOString().slice(0, 10);
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) throw bad('date must look like 2026-12-31');
  return v;
};
const noteOf = (v: unknown) => {
  if (typeof v !== 'string' || !v.trim()) throw bad('note required');
  return v.trim();
};

export const extraRoutes: Route[] = [
  ['GET', /^\/api\/recipes\/(\d+)\/cover$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    if (!r.cover) throw new HttpError(404, 'no cover photo');
    return new Response(readFileSync(photoPath(c, r.id)), { headers: { 'content-type': r.cover, 'cache-control': 'private, max-age=31536000, immutable' } });
  }],
  ['PUT', /^\/api\/recipes\/(\d+)\/cover$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    if (!(c.body instanceof Uint8Array)) throw bad('send the image as the request body');
    storeCover(c, r.id, c.body);
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/cover$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    requireEdit(c, r);
    removeCoverFile(c, r.id);
    c.db.prepare('UPDATE recipes SET cover = NULL, cover_at = NULL WHERE id = ?').run(r.id);
  }],

  // Favourites are private: only the asking Cook's own stars are ever read.
  ['PUT', /^\/api\/recipes\/(\d+)\/favourite$/, (c) => {
    c.db.prepare('INSERT OR IGNORE INTO favourites (user_id, recipe_id) VALUES (?, ?)').run(c.user!.id, loadRecipe(c, c.params[0]).id);
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/favourite$/, (c) => {
    c.db.prepare('DELETE FROM favourites WHERE user_id = ? AND recipe_id = ?').run(c.user!.id, loadRecipe(c, c.params[0]).id);
  }],

  ['GET', /^\/api\/recipes\/(\d+)\/cooklog$/, (c) => logOut(c, loadRecipe(c, c.params[0]).id)],
  ['POST', /^\/api\/recipes\/(\d+)\/cooklog$/, (c) => {
    const r = loadRecipe(c, c.params[0]);
    const note = noteOf(c.body.note), date = dateOf(c.body.date);
    const versionId = c.body.versionId ?? headVersion(c, r.id).id;
    if (!c.db.prepare('SELECT 1 FROM versions WHERE id = ? AND recipe_id = ?').get(Number(versionId), r.id)) throw new HttpError(404, 'version not found');
    const id = Number(c.db.prepare('INSERT INTO cook_log (recipe_id, version_id, user_id, date, note) VALUES (?,?,?,?,?)').run(r.id, versionId, c.user!.id, date, note).lastInsertRowid);
    return { id, __status: 201 };
  }],
  ['PUT', /^\/api\/recipes\/(\d+)\/cooklog\/(\d+)$/, (c) => {
    const { e } = entry(c);
    if (e.user_id !== c.user!.id) throw new HttpError(403, 'only the Cook who wrote it can edit an entry');
    c.db.prepare('UPDATE cook_log SET note = ?, date = ? WHERE id = ?').run(noteOf(c.body.note), c.body.date === undefined ? e.date : dateOf(c.body.date), e.id);
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/cooklog\/(\d+)$/, (c) => {
    const { e } = entry(c);
    if (e.user_id !== c.user!.id && c.user!.role !== 'admin') throw new HttpError(403, 'only the Cook who wrote it, or an Admin, can delete an entry');
    c.db.prepare('DELETE FROM cook_log WHERE id = ?').run(e.id);
  }],

  ['GET', /^\/api\/shopping$/, (c) => shoppingOut(c)],
  ['POST', /^\/api\/shopping\/recipes$/, (c) => {
    const r = loadRecipe(c, c.body.recipeId);
    const servings = c.body.servings;
    if (typeof servings !== 'number' || !(servings > 0)) throw bad('servings must be a positive number');
    const v = headVersion(c, r.id, c.body.branchId ?? null);
    if (!v) throw new HttpError(404, 'branch not found');
    const content = JSON.parse(v.content) as Content;
    const addId = Number(c.db.prepare('INSERT INTO shop_adds (user_id, recipe_id, version_id, servings) VALUES (?,?,?,?)').run(c.user!.id, r.id, v.id, servings).lastInsertRowid);
    for (const i of content.ingredients) {
      const key = lineKey(i);
      let line = c.db.prepare('SELECT id FROM shop_lines WHERE user_id = ? AND key = ? AND extra = 0').get(c.user!.id, key) as any;
      line ??= { id: Number(c.db.prepare('INSERT INTO shop_lines (user_id, key, item, unit, text) VALUES (?,?,?,?,?)').run(c.user!.id, key, i.item, i.unit, i.text).lastInsertRowid) };
      // text-only lines contribute 0, so listing one twice still shows it once
      c.db.prepare('INSERT INTO shop_contribs (add_id, line_id, qty) VALUES (?,?,?)').run(addId, line.id, i.qty == null ? 0 : i.qty * servings / content.servings);
    }
    return { id: addId, __status: 201 };
  }],
  ['DELETE', /^\/api\/shopping\/recipes\/(\d+)$/, (c) => {
    if (!c.db.prepare('SELECT 1 FROM shop_adds WHERE id = ? AND user_id = ?').get(Number(c.params[0]), c.user!.id)) throw new HttpError(404, 'not on your list');
    dropAdds(c, 'id = ?', Number(c.params[0]));
  }],
  ['POST', /^\/api\/shopping\/items$/, (c) => {
    const text = noteOf(c.body.text);
    const id = Number(c.db.prepare('INSERT INTO shop_lines (user_id, key, item, extra) VALUES (?,?,?,1)').run(c.user!.id, 'extra:' + text.toLowerCase(), text).lastInsertRowid);
    return { id, __status: 201 };
  }],
  ['PATCH', /^\/api\/shopping\/lines\/(\d+)$/, (c) => {
    const l = ownLine(c, c.params[0]);
    if (typeof c.body.ticked !== 'boolean') throw bad('ticked must be true or false');
    c.db.prepare('UPDATE shop_lines SET ticked = ? WHERE id = ?').run(c.body.ticked ? 1 : 0, l.id);
  }],
  ['DELETE', /^\/api\/shopping\/ticked$/, (c) => {
    const lines = c.db.prepare('SELECT id FROM shop_lines WHERE user_id = ? AND ticked = 1').all(c.user!.id) as any[];
    for (const l of lines) {
      c.db.prepare('DELETE FROM shop_contribs WHERE line_id = ?').run(l.id);
      c.db.prepare('DELETE FROM shop_lines WHERE id = ?').run(l.id);
    }
    // an addition left with nothing on the list is gone from "Recipes on your list"
    c.db.prepare('DELETE FROM shop_adds WHERE user_id = ? AND id NOT IN (SELECT add_id FROM shop_contribs)').run(c.user!.id);
  }],
];
