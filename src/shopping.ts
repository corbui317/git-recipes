// Shopping list: an addition remembers what it put on each line, so removing a Recipe takes exactly that back.
// This module owns shop_adds, shop_lines and shop_contribs.
import type { DatabaseSync } from 'node:sqlite';
import { HttpError, LIMIT, bad, noteOf } from './http.ts';
import { tx } from './db.ts';
import type { Ctx, Route } from './app.ts';
import * as history from './history.ts';
import { openRecipe } from './access.ts';

const lineKey = (i: any) => (i.qty == null ? 'text:' + [i.text, i.item].filter(Boolean).join(' ').toLowerCase() : `${i.item.toLowerCase()}|${i.unit ?? ''}`);
const round = (n: number) => Math.round(n * 100) / 100;

// Drops lines nothing contributes to any more (extra items are kept). Call after anything that may have removed additions.
export const tidyShopping = (db: DatabaseSync) => {
  db.prepare('DELETE FROM shop_lines WHERE extra = 0 AND id NOT IN (SELECT line_id FROM shop_contribs)').run();
};

export const viewList = (db: DatabaseSync, userId: number) => ({
  recipes: (db.prepare('SELECT id, recipe_id, servings, version_id FROM shop_adds WHERE user_id = ? ORDER BY id').all(userId) as any[]).map((a) => ({
    id: a.id, recipeId: a.recipe_id, servings: a.servings, title: history.get(db, a.recipe_id, a.version_id).content.title,
  })),
  lines: (db.prepare('SELECT l.*, (SELECT SUM(qty) FROM shop_contribs WHERE line_id = l.id) total FROM shop_lines l WHERE user_id = ? ORDER BY extra, item COLLATE NOCASE, id').all(userId) as any[]).map((l) => ({
    id: l.id, item: l.item, unit: l.unit, qty: l.total == null || l.key.startsWith('text:') ? null : round(l.total), text: l.text, extra: !!l.extra, ticked: !!l.ticked,
  })),
});

export function addRecipe(db: DatabaseSync, userId: number, recipeId: number, servings: unknown, branchRaw: unknown) {
  if (typeof servings !== 'number' || !(servings > 0)) throw bad('servings must be a positive number');
  if (branchRaw === '') throw new HttpError(404, 'branch not found'); // history.line reads '' as the Main line
  const v = history.head(db, recipeId, history.line(db, recipeId, branchRaw));
  return tx(db, () => {
  const addId = Number(db.prepare('INSERT INTO shop_adds (user_id, recipe_id, version_id, servings) VALUES (?,?,?,?)').run(userId, recipeId, v.id, servings).lastInsertRowid);
  for (const i of v.content.ingredients) {
    const key = lineKey(i);
    let line = db.prepare('SELECT id FROM shop_lines WHERE user_id = ? AND key = ? AND extra = 0').get(userId, key) as any;
    line ??= { id: Number(db.prepare('INSERT INTO shop_lines (user_id, key, item, unit, text) VALUES (?,?,?,?,?)').run(userId, key, i.item, i.unit, i.text).lastInsertRowid) };
    if (i.qty) db.prepare('UPDATE shop_lines SET ticked = 0 WHERE id = ?').run(line.id); // there is more to buy
    // text-only lines contribute 0, so listing one twice still shows it once
    db.prepare('INSERT INTO shop_contribs (add_id, line_id, qty) VALUES (?,?,?)').run(addId, line.id, i.qty == null ? 0 : i.qty * servings / v.content.servings);
  }
  return addId;
  });
}

export function removeRecipe(db: DatabaseSync, userId: number, addId: number) {
  if (!db.prepare('SELECT 1 FROM shop_adds WHERE id = ? AND user_id = ?').get(addId, userId)) throw new HttpError(404, 'not on your list');
  db.prepare('DELETE FROM shop_adds WHERE id = ?').run(addId); // cascades to its contributions
  tidyShopping(db);
}

export const addItem = (db: DatabaseSync, userId: number, text: string) =>
  Number(db.prepare('INSERT INTO shop_lines (user_id, key, item, extra) VALUES (?,?,?,1)').run(userId, 'extra:' + text.toLowerCase(), text).lastInsertRowid);

export function tick(db: DatabaseSync, userId: number, lineId: number, ticked: unknown) {
  if (!db.prepare('SELECT 1 FROM shop_lines WHERE id = ? AND user_id = ?').get(lineId, userId)) throw new HttpError(404, 'line not found');
  if (typeof ticked !== 'boolean') throw bad('ticked must be true or false');
  db.prepare('UPDATE shop_lines SET ticked = ? WHERE id = ?').run(ticked ? 1 : 0, lineId);
}

export function clearTicked(db: DatabaseSync, userId: number) {
  db.prepare('DELETE FROM shop_lines WHERE user_id = ? AND ticked = 1').run(userId); // cascades to their contributions
  // an addition left with nothing on the list is gone from "Recipes on your list"
  db.prepare('DELETE FROM shop_adds WHERE user_id = ? AND id NOT IN (SELECT add_id FROM shop_contribs)').run(userId);
}

export const shoppingRoutes: Route[] = [
  ['GET', /^\/api\/shopping$/, (c) => viewList(c.db, c.user!.id), { token: { area: 'shopping', level: 'see' } }],
  ['POST', /^\/api\/shopping\/recipes$/, (c) => {
    const r = openRecipe(c, 'see', c.body.recipeId);
    return { id: addRecipe(c.db, c.user!.id, r.id, c.body.servings, c.body.branchId), __status: 201 };
  }, { token: { area: 'shopping', level: 'change' } }],
  ['DELETE', /^\/api\/shopping\/recipes\/(\d+)$/, (c) => removeRecipe(c.db, c.user!.id, Number(c.params[0])), { token: { area: 'shopping', level: 'change' } }],
  ['POST', /^\/api\/shopping\/items$/, (c) => ({ id: addItem(c.db, c.user!.id, noteOf(c.body.text, LIMIT.shopping)), __status: 201 }), { token: { area: 'shopping', level: 'change' } }],
  ['PATCH', /^\/api\/shopping\/lines\/(\d+)$/, (c) => tick(c.db, c.user!.id, Number(c.params[0]), c.body.ticked), { token: { area: 'shopping', level: 'change' } }],
  ['DELETE', /^\/api\/shopping\/ticked$/, (c) => clearTicked(c.db, c.user!.id), { token: { area: 'shopping', level: 'change' } }],
];
