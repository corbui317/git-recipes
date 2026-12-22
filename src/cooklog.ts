// Cook log: entries sit outside history; each names the Version the Cook cooked.
import { HttpError, bad, noteOf } from './http.ts';
import type { Ctx, Route } from './app.ts';
import * as history from './history.ts';
import { openRecipe } from './access.ts';

const logOut = (c: Ctx, recipeId: number) =>
  (c.db.prepare('SELECT e.*, u.name cook FROM cook_log e JOIN users u ON u.id = e.user_id WHERE e.recipe_id = ? ORDER BY e.date DESC, e.id DESC').all(recipeId) as any[]).map((e) => {
    const v = history.get(c.db, recipeId, e.version_id);
    return {
      id: e.id, versionId: e.version_id, versionN: v.n, branchName: v.branchName, cookId: e.user_id, cookName: e.cook,
      date: e.date, note: e.note, canEdit: e.user_id === c.user!.id,
      canDelete: e.user_id === c.user!.id || c.user!.role === 'admin',
    };
  });
const entry = (c: Ctx) => {
  const r = openRecipe(c, 'see');
  const e = c.db.prepare('SELECT * FROM cook_log WHERE id = ? AND recipe_id = ?').get(Number(c.params[1]), r.id) as any;
  if (!e) throw new HttpError(404, 'entry not found');
  return e;
};
const dateOf = (v: unknown) => {
  if (v == null) return new Date().toISOString().slice(0, 10);
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) throw bad('date must look like 2026-12-31');
  // Date rolls 31 February over into March instead of refusing it.
  if (new Date(v).toISOString().slice(0, 10) !== v) throw bad('that date does not exist');
  return v;
};

export const cookLogRoutes: Route[] = [
  ['GET', /^\/api\/recipes\/(\d+)\/cooklog$/, (c) => logOut(c, openRecipe(c, 'see').id), { token: { area: 'cooklog', level: 'see' } }],
  ['POST', /^\/api\/recipes\/(\d+)\/cooklog$/, (c) => {
    const r = openRecipe(c, 'see');
    const note = noteOf(c.body.note), date = dateOf(c.body.date);
    const v = c.body.versionId == null ? history.head(c.db, r.id) : history.get(c.db, r.id, c.body.versionId);
    const id = Number(c.db.prepare('INSERT INTO cook_log (recipe_id, version_id, user_id, date, note) VALUES (?,?,?,?,?)').run(r.id, v.id, c.user!.id, date, note).lastInsertRowid);
    return { id, __status: 201 };
  }, { token: { area: 'cooklog', level: 'change' } }],
  ['PUT', /^\/api\/recipes\/(\d+)\/cooklog\/(\d+)$/, (c) => {
    const e = entry(c);
    if (e.user_id !== c.user!.id) throw new HttpError(403, 'only the Cook who wrote it can edit an entry');
    c.db.prepare('UPDATE cook_log SET note = ?, date = ? WHERE id = ?').run(noteOf(c.body.note), c.body.date === undefined ? e.date : dateOf(c.body.date), e.id);
  }, { token: { area: 'cooklog', level: 'change' } }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/cooklog\/(\d+)$/, (c) => {
    const e = entry(c);
    if (e.user_id !== c.user!.id && c.user!.role !== 'admin') throw new HttpError(403, 'only the Cook who wrote it, or an Admin, can delete an entry');
    c.db.prepare('DELETE FROM cook_log WHERE id = ?').run(e.id);
  }, { token: { area: 'cooklog', level: 'change' } }],
];
