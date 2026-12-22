// Favourites are private: only the asking Cook's own stars are ever read.
import type { DatabaseSync } from 'node:sqlite';
import type { Route } from './app.ts';
import { openRecipe } from './access.ts';

export const favouriteIds = (db: DatabaseSync, userId: number) =>
  new Set((db.prepare('SELECT recipe_id FROM favourites WHERE user_id = ?').all(userId) as any[]).map((f) => f.recipe_id as number));
export const isFavourite = (db: DatabaseSync, userId: number, recipeId: number) => favouriteIds(db, userId).has(recipeId);

export const favouriteRoutes: Route[] = [
  ['PUT', /^\/api\/recipes\/(\d+)\/favourite$/, (c) => {
    c.db.prepare('INSERT OR IGNORE INTO favourites (user_id, recipe_id) VALUES (?, ?)').run(c.user!.id, openRecipe(c, 'see').id);
  }, { token: { area: 'favourites', level: 'change' } }],
  ['DELETE', /^\/api\/recipes\/(\d+)\/favourite$/, (c) => {
    c.db.prepare('DELETE FROM favourites WHERE user_id = ? AND recipe_id = ?').run(c.user!.id, openRecipe(c, 'see').id);
  }, { token: { area: 'favourites', level: 'change' } }],
];
