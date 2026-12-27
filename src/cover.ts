// Cover photo: a file next to the database, outside history.
import { writeFileSync, readFileSync, unlinkSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError, bad } from './http.ts';
import type { Ctx, Route } from './app.ts';
import { openRecipe } from './access.ts';

const MAX_PHOTO = 5_000_000;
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

export function sendCover(c: Ctx, r: any) {
  if (!r.cover) throw new HttpError(404, 'no cover photo');
  return new Response(readFileSync(photoPath(c, r.id)), { headers: { 'content-type': r.cover, 'cache-control': 'private, max-age=31536000, immutable',
    // a crafted image must never act as a page
    'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-origin' } });
}

export const coverRoutes: Route[] = [
  ['GET', /^\/api\/recipes\/(\d+)\/cover$/, (c) => sendCover(c, openRecipe(c, 'see')), { token: { area: 'recipes', level: 'see' } }],
  ['PUT', /^\/api\/recipes\/(\d+)\/cover$/, (c) => {
    const r = openRecipe(c, 'edit');
    storeCover(c, r.id, c.body);
  }, { image: true, token: { area: 'recipes', level: 'change' } }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/cover$/, (c) => {
    const r = openRecipe(c, 'edit');
    removeCoverFile(c, r.id);
    c.db.prepare('UPDATE recipes SET cover = NULL, cover_at = NULL WHERE id = ?').run(r.id);
  }],
];
