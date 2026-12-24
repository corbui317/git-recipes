// History: the only code that touches the `versions` and `branches` tables.
// Hands back Versions with parsed Content and throws the app's HttpErrors itself.
import type { DatabaseSync } from 'node:sqlite';
import { HttpError, LIMIT, bad, text } from './http.ts';
import { tx } from './db.ts';
import type { Content } from './content.ts';

export type Version = {
  id: number; n: number; recipeId: number; branchId: number | null; branchName: string | null;
  parents: number[]; authorId: number; authorName: string; note: string; createdAt: string; content: Content;
};

const SEL = `SELECT v.*, u.name author_name, b.name branch_name FROM versions v
  JOIN users u ON u.id = v.author_id LEFT JOIN branches b ON b.id = v.branch_id`;
const out = (v: any): Version => ({
  id: v.id, n: v.n, recipeId: v.recipe_id, branchId: v.branch_id, branchName: v.branch_name,
  parents: [v.parent1, v.parent2].filter(Boolean), authorId: v.author_id, authorName: v.author_name,
  note: v.note, createdAt: v.created_at, content: JSON.parse(v.content),
});

// The newest Version of a line (null branch = Main line). A line always has one.
export const head = (db: DatabaseSync, recipeId: number, branchId: number | null = null) =>
  out(db.prepare(SEL + ' WHERE v.recipe_id = ? AND v.branch_id IS ? ORDER BY v.id DESC LIMIT 1').get(recipeId, branchId));

export function get(db: DatabaseSync, recipeId: number, versionId: unknown) {
  const v = db.prepare(SEL + ' WHERE v.id = ? AND v.recipe_id = ?').get(Number(versionId), recipeId);
  if (!v) throw new HttpError(404, 'version not found');
  return out(v);
}

// Newest first.
export const list = (db: DatabaseSync, recipeId: number, branchId: number | null = null) =>
  db.prepare(SEL + ' WHERE v.recipe_id = ? AND v.branch_id IS ? ORDER BY v.id DESC').all(recipeId, branchId).map(out);

// Every Version of every line, oldest first (for export).
export const all = (db: DatabaseSync, recipeId: number) =>
  db.prepare(SEL + ' WHERE v.recipe_id = ? ORDER BY v.id').all(recipeId).map(out);

export function save(
  db: DatabaseSync,
  o: { recipeId: number; branchId: number | null; content: Content; note: unknown; authorId: number; parent2?: number | null; parent1?: number; baseVersionId?: unknown },
) {
  const note = text(o.note, LIMIT.change, 'change note');
  const prev = db.prepare('SELECT id, n FROM versions WHERE recipe_id = ? AND branch_id IS ? ORDER BY id DESC LIMIT 1')
    .get(o.recipeId, o.branchId) as any;
  // The Version the writer started from; a save that leaves it out overwrites as before.
  const base = o.baseVersionId;
  if (base != null) {
    if (!Number.isInteger(base)) throw bad('baseVersionId must be a whole number');
    if (base !== prev?.id) {
      const names = db.prepare('SELECT DISTINCT u.name FROM versions v JOIN users u ON u.id = v.author_id WHERE v.recipe_id = ? AND v.branch_id IS ? AND v.id > ?')
        .all(o.recipeId, o.branchId, base as number).map((r: any) => r.name).join(', ');
      throw new HttpError(409, `${names || 'someone'} saved a newer version since the one you started from`, { newestVersionId: prev?.id });
    }
  }
  return Number(db.prepare(
    'INSERT INTO versions (recipe_id, branch_id, n, parent1, parent2, author_id, note, created_at, content) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(o.recipeId, o.branchId, (prev?.n ?? 0) + 1, o.parent1 ?? prev?.id ?? null, o.parent2 ?? null, o.authorId, note, new Date().toISOString(), JSON.stringify(o.content)).lastInsertRowid);
}

// Resolves a branch id from request input (absent means the Main line) and checks it belongs to the recipe.
export function line(db: DatabaseSync, recipeId: number, raw: unknown, forWrite = false) {
  if (raw == null || raw === '') return null;
  const b = db.prepare('SELECT * FROM branches WHERE id = ? AND recipe_id = ?').get(Number(raw), recipeId) as any;
  if (!b) throw new HttpError(404, 'branch not found');
  if (forWrite && b.merged) throw new HttpError(409, 'branch is already merged');
  return b.id as number;
}

export const branches = (db: DatabaseSync, recipeId: number) =>
  db.prepare('SELECT id, name, merged FROM branches WHERE recipe_id = ?').all(recipeId) as { id: number; name: string; merged: number }[];

// Starts a Branch from a Main line Version (the newest unless one is named) and saves its first Version,
// then `change` on top of it, all or nothing.
export function startBranch(db: DatabaseSync, recipeId: number, name: unknown, authorId: number, versionId?: unknown, change?: { content: Content; note: string }) {
  const n = text(name, LIMIT.name, 'branch name');
  const main = versionId == null ? head(db, recipeId) : get(db, recipeId, versionId);
  if (main.branchId !== null) throw bad('a branch starts from a Main line version');
  return tx(db, () => {
    const id = Number(db.prepare('INSERT INTO branches (recipe_id, name, base_version_id) VALUES (?, ?, ?)').run(recipeId, n, main.id).lastInsertRowid);
    save(db, { recipeId, branchId: id, content: main.content, note: 'Branch started', authorId, parent1: main.id });
    if (change) save(db, { recipeId, branchId: id, ...change, authorId });
    return id;
  });
}

// Removes the Branch; the schema cascades to its Versions and anything that pointed at them.
export function dropBranch(db: DatabaseSync, recipeId: number, raw: unknown) {
  db.prepare('DELETE FROM branches WHERE id = ?').run(line(db, recipeId, raw, true)!);
}

export const markMerged = (db: DatabaseSync, branchId: number) => { db.prepare('UPDATE branches SET merged = 1 WHERE id = ?').run(branchId); };

// The Main line Version a Branch started from.
export const branchBase = (db: DatabaseSync, branchId: number) =>
  (db.prepare('SELECT base_version_id FROM branches WHERE id = ?').get(branchId) as any).base_version_id as number;

// How many Main line Versions came after the given one (Fork info).
export const countMainAfter = (db: DatabaseSync, recipeId: number, versionId: number) =>
  (db.prepare('SELECT COUNT(*) n FROM versions WHERE recipe_id = ? AND branch_id IS NULL AND id > ?').get(recipeId, versionId) as any).n as number;

// The newest Versions of every line, for the tree. No Content. A Pull is a Version whose second parent is another Recipe's.
export function tree(db: DatabaseSync, recipeId: number, before: number | null, limit: number) {
  const rows = db.prepare(`SELECT v.id, v.n, v.note, v.created_at, v.branch_id line, v.parent1, v.parent2, u.name author_name,
      (SELECT recipe_id FROM versions p WHERE p.id = v.parent2) p2recipe
    FROM versions v JOIN users u ON u.id = v.author_id WHERE v.recipe_id = ? AND v.id < ? ORDER BY v.id DESC LIMIT ?`)
    .all(recipeId, before ?? Number.MAX_SAFE_INTEGER, limit + 1) as any[];
  const page = rows.slice(0, limit);
  return {
    versions: page.map((v) => ({ id: v.id, n: v.n, note: v.note, authorName: v.author_name, createdAt: v.created_at, line: v.line, parents: [v.parent1, v.parent2].filter(Boolean) })),
    lines: [{ id: null, name: 'Main line', merged: false }, ...branches(db, recipeId).map((b) => ({ id: b.id, name: b.name, merged: !!b.merged }))],
    next: rows.length > limit ? page[page.length - 1].id : null,
    pulls: page.filter((v) => v.p2recipe != null && v.p2recipe !== recipeId).map((v) => v.id),
  };
}
