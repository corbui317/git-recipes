// Categories: every Cook can list them, only an Admin changes them.
import { HttpError, LIMIT, text } from './http.ts';
import type { Ctx, Route } from './app.ts';
import { requireAdmin } from './auth.ts';

export const categoryRoutes: Route[] = [
  ['GET', /^\/api\/categories$/, (c) => c.db.prepare('SELECT id, name FROM categories ORDER BY id').all(), { token: { area: 'recipes', level: 'see' } }],
  ['POST', /^\/api\/categories$/, (c) => {
    requireAdmin(c);
    const id = Number(upsertCategory(c, null));
    c.audit('admin.category.create', { detail: { id } });
    return { id, __status: 201 };
  }],
  ['PATCH', /^\/api\/categories\/(\d+)$/, (c) => {
    requireAdmin(c);
    upsertCategory(c, Number(c.params[0]));
    c.audit('admin.category.rename', { detail: { id: Number(c.params[0]) } });
  }],
  ['DELETE', /^\/api\/categories\/(\d+)$/, (c) => {
    requireAdmin(c);
    c.db.prepare('UPDATE recipes SET category_id = NULL WHERE category_id = ?').run(Number(c.params[0]));
    c.db.prepare('DELETE FROM categories WHERE id = ?').run(Number(c.params[0]));
    c.audit('admin.category.delete', { detail: { id: Number(c.params[0]) } });
  }],
];

function upsertCategory(c: Ctx, id: number | null) {
  const name = text(c.body.name, LIMIT.category, 'name');
  if (c.db.prepare('SELECT 1 FROM categories WHERE name = ?').get(name)) throw new HttpError(409, 'category exists');
  if (id === null) return c.db.prepare('INSERT INTO categories (name) VALUES (?)').run(name).lastInsertRowid;
  if (!c.db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(name, id).changes) throw new HttpError(404, 'category not found');
}
