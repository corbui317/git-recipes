// Share links: a view-only page for one Recipe, opened without an account. It shows the Main line's latest Version and nothing about any Cook.
import { randomBytes } from 'node:crypto';
import { HttpError } from './http.ts';
import type { Ctx, Route } from './app.ts';
import { openRecipe } from './access.ts';
import { sendCover } from './cover.ts';
import * as history from './history.ts';

function openShared(c: Ctx) {
  const r = c.db.prepare('SELECT * FROM recipes WHERE share_token = ?').get(c.params[0]) as any;
  if (!r) throw new HttpError(404, 'this link has been turned off or is wrong');
  return r;
}

export const shareRoutes: Route[] = [
  // Asking again gives the same link, so one already sent keeps working.
  ['POST', /^\/api\/recipes\/(\d+)\/share$/, (c) => {
    const r = openRecipe(c, 'manage');
    if (r.share_token) return { token: r.share_token };
    // Stored as is, not hashed, so the link can be shown again: it opens only a Recipe that sits in the same database.
    const token = randomBytes(24).toString('base64url');
    c.db.prepare('UPDATE recipes SET share_token = ? WHERE id = ?').run(token, r.id);
    c.audit('recipe.share', { detail: { recipe: r.id } });
    return { token, __status: 201 };
  }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/share$/, (c) => {
    const r = openRecipe(c, 'manage');
    if (!r.share_token) return;
    c.db.prepare('UPDATE recipes SET share_token = NULL WHERE id = ?').run(r.id);
    c.audit('recipe.unshare', { detail: { recipe: r.id } });
  }],
  ['GET', /^\/api\/shared\/([\w-]+)$/, (c) => {
    const r = openShared(c);
    return { content: history.head(c.db, r.id).content, source: r.source, coverAt: r.cover_at };
  }, { open: true }],
  ['GET', /^\/api\/shared\/([\w-]+)\/cover$/, (c) => sendCover(c, openShared(c)), { open: true }],
];
