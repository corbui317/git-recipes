import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import * as history from '../src/history.ts';

function fresh() {
  const db = openDb(join(mkdtempSync(join(tmpdir(), 'gr-')), 'h.db'));
  db.prepare("INSERT INTO users (name, password, role) VALUES ('ann', 'x', 'admin')").run();
  const recipe = () => Number(db.prepare('INSERT INTO recipes (owner_id) VALUES (1)').run().lastInsertRowid);
  const content = { title: 'T', ingredients: [], steps: [], prepMinutes: null, cookMinutes: null, servings: 2, notes: '' };
  return { db, recipe, content };
}

test('a saved Version comes back with parsed Content and its author', () => {
  const { db, recipe, content } = fresh();
  const r = recipe();
  const id = history.save(db, { recipeId: r, branchId: null, content, note: 'first', authorId: 1 });
  const v = history.get(db, r, id);
  assert.deepEqual([v.content, v.authorName, v.n], [content, 'ann', 1]);
  assert.throws(() => history.save(db, { recipeId: r, branchId: null, content, note: ' ', authorId: 1 }), /change note required/);
});

test('a write to a merged Branch is refused', () => {
  const { db, recipe, content } = fresh();
  const r = recipe();
  history.save(db, { recipeId: r, branchId: null, content, note: 'first', authorId: 1 });
  const b = history.startBranch(db, r, 'x', 1);
  assert.equal(history.line(db, r, b, true), b);
  history.markMerged(db, b);
  assert.throws(() => history.line(db, r, b, true), /already merged/);
  assert.equal(history.line(db, r, b), b); // reading is still fine
});

test("another Recipe's Branch is not found", () => {
  const { db, recipe, content } = fresh();
  const [r1, r2] = [recipe(), recipe()];
  for (const r of [r1, r2]) history.save(db, { recipeId: r, branchId: null, content, note: 'first', authorId: 1 });
  const b = history.startBranch(db, r1, 'x', 1);
  assert.throws(() => history.line(db, r2, b), /branch not found/);
});
