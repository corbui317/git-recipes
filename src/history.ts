// History: the only code that touches the `versions` and `branches` tables.
// Hands back Versions with parsed Content and throws the app's HttpErrors itself.
import type { DatabaseSync } from 'node:sqlite';
import { HttpError, bad } from './http.ts';
import type { Content } from './recipes.ts';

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
  o: { recipeId: number; branchId: number | null; content: Content; note: unknown; authorId: number; parent2?: number | null; parent1?: number },
) {
  if (typeof o.note !== 'string' || !o.note.trim()) throw bad('change note required');
  const prev = db.prepare('SELECT id, n FROM versions WHERE recipe_id = ? AND branch_id IS ? ORDER BY id DESC LIMIT 1')
    .get(o.recipeId, o.branchId) as any;
  return Number(db.prepare(
    'INSERT INTO versions (recipe_id, branch_id, n, parent1, parent2, author_id, note, created_at, content) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(o.recipeId, o.branchId, (prev?.n ?? 0) + 1, o.parent1 ?? prev?.id ?? null, o.parent2 ?? null, o.authorId, o.note.trim(), new Date().toISOString(), JSON.stringify(o.content)).lastInsertRowid);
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

// Starts a Branch from the Main line's newest Version and saves its first Version.
export function startBranch(db: DatabaseSync, recipeId: number, name: unknown, authorId: number) {
  if (typeof name !== 'string' || !name.trim()) throw bad('branch name required');
  const main = head(db, recipeId);
  const id = Number(db.prepare('INSERT INTO branches (recipe_id, name, base_version_id) VALUES (?, ?, ?)').run(recipeId, name.trim(), main.id).lastInsertRowid);
  save(db, { recipeId, branchId: id, content: main.content, note: 'Branch started', authorId, parent1: main.id });
  return id;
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
