// Opening a Recipe and checking what the Cook may do with it, in one call.
import { HttpError } from './http.ts';
import type { Ctx } from './app.ts';

export const canManage = (c: Ctx, r: any) => c.user!.role === 'admin' || r.owner_id === c.user!.id;
export const canEdit = (c: Ctx, r: any) =>
  canManage(c, r) || !!c.db.prepare('SELECT 1 FROM contributors WHERE recipe_id = ? AND user_id = ?').get(r.id, c.user!.id);

// The Recipe named in the address (or by id), for seeing, editing or managing. A missing one is 404 before any 403.
export function openRecipe(c: Ctx, access: 'see' | 'edit' | 'manage', id: string | number = c.params[0]) {
  const r = c.db.prepare('SELECT * FROM recipes WHERE id = ?').get(Number(id)) as any;
  if (!r) throw new HttpError(404, 'recipe not found');
  if (access === 'edit' && !canEdit(c, r)) throw new HttpError(403, 'only the Owner or a Contributor can do this');
  if (access === 'manage' && !canManage(c, r)) throw new HttpError(403, 'only the Owner can do this');
  return r;
}
