// Merge and Pull are one flow: a source of changes is previewed, then committed onto the Main line.
import type { DatabaseSync } from 'node:sqlite';
import { HttpError } from './http.ts';
import { tx } from './db.ts';
import * as history from './history.ts';
import { merge, apply, type Choices, type MergeResult } from './merge.ts';

export type Incoming = { recipeId: number; result: MergeResult; tip: number; moved: () => void };

// A Branch of this Recipe, merged into its Main line.
export function fromBranch(db: DatabaseSync, recipeId: number, branchRaw: unknown): Incoming {
  const bid = history.line(db, recipeId, branchRaw, true)!;
  const tip = history.head(db, recipeId, bid);
  const base = history.get(db, recipeId, history.branchBase(db, bid)).content;
  return { recipeId, tip: tip.id, result: merge(base, history.head(db, recipeId).content, tip.content), moved: () => history.markMerged(db, bid) };
}

// A Fork's Original. Changes flow only Original -> Fork: base is the Original Version the Fork is caught up to.
export function fromOriginal(db: DatabaseSync, fork: any): Incoming {
  if (!fork.original_id) throw new HttpError(409, fork.original_deleted ? 'original deleted' : 'not a fork');
  const tip = history.head(db, fork.original_id);
  if (tip.id === fork.pulled_version_id) throw new HttpError(409, 'nothing new to pull');
  const base = history.get(db, fork.original_id, fork.pulled_version_id).content;
  return {
    recipeId: fork.id, tip: tip.id, result: merge(base, history.head(db, fork.id).content, tip.content),
    moved: () => { db.prepare('UPDATE recipes SET pulled_version_id = ? WHERE id = ?').run(tip.id, fork.id); },
  };
}

export const preview = (s: Incoming) => ({ changes: s.result.changes, conflicts: s.result.conflicts });

// Applies the Cook's choices (unresolved Conflicts answer 409 and name each one), saves on the Main line
// with the source tip as second parent, then moves the pointer.
export function commit(db: DatabaseSync, s: Incoming, authorId: number, choices: Choices | null | undefined, note: unknown) {
  choices ??= {};
  if (typeof choices !== 'object' || Array.isArray(choices) || Object.values(choices).some((v: unknown) => !['ours', 'theirs', '', null].includes(v as string)))
    throw new HttpError(400, 'each choice is ours or theirs');
  let content;
  try {
    content = apply(s.result, choices);
  } catch (e: any) {
    if (!e.unresolved) throw e;
    throw new HttpError(409, 'unresolved conflicts', { conflicts: e.unresolved });
  }
  return tx(db, () => {
    const versionId = history.save(db, { recipeId: s.recipeId, branchId: null, content, note, authorId, parent2: s.tip });
    s.moved();
    return { versionId };
  });
}
