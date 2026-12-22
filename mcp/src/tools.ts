// The MCP tools. Each is a thin call to /api/token/*; the scope it needs is in its description and enforced by the api.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ApiError, type Api } from './api.ts';

const id = z.number().int().positive();
const lineId = z.string().optional().describe('line id: send it back for an existing line, leave it out for a new one');
// nullish: get_recipe returns null for the empty ones, and those lines must be accepted back as read
const ingredient = z.object({ id: lineId, item: z.string(), qty: z.number().nullish(), unit: z.string().nullish(), text: z.string().nullish().describe('free text such as "a pinch", used when there is no qty') });
const step = z.object({ id: lineId, text: z.string() });
const choices = z.record(z.string(), z.enum(['ours', 'theirs'])).optional().describe('for each Conflict, by the name the preview gives it: "ours" (keep what the Recipe has) or "theirs" (take the incoming change)');
const content = {
  title: z.string(), servings: z.number().positive(), ingredients: z.array(ingredient), steps: z.array(step),
  prepMinutes: z.number().optional(), cookMinutes: z.number().optional(), notes: z.string().optional(),
};
const branch = z.number().int().positive().optional().describe('Branch id; leave out for the Main line');
const qs = (o: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v));
  return p.size ? `?${p}` : '';
};

const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: data === undefined || data === null ? 'Done.' : JSON.stringify(data, null, 1) }] });
// A failed call is a tool error the model can read and react to, never a crash.
const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof ApiError ? e.message : `unexpected error: ${(e as Error).message}` }] });

export function registerTools(server: McpServer, api: Api) {
  const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (a: z.infer<z.ZodObject<S>>) => Promise<unknown>) =>
    server.registerTool(name, { description, inputSchema: shape }, (async (a: any) => { try { return ok(await run(a)); } catch (e) { return fail(e); } }) as any);

  tool('search_recipes', 'Search and list Recipes. Needs recipes: see (with favourites_only: favourites: see instead).',
    { q: z.string().optional().describe('matches title, category, tag or ingredient'), ingredient: z.string().optional(), category: id.optional().describe('category id'), tag: z.string().optional(), favourites_only: z.boolean().optional() },
    (a) => api('GET', '/recipes' + qs({ q: a.q, ingredient: a.ingredient, category: a.category, tag: a.tag, favourites: a.favourites_only ? 1 : undefined })));

  tool('list_categories', 'List Recipe categories (ids for search_recipes). Needs recipes: see.', {}, () => api('GET', '/categories'));

  tool('get_recipe', 'Get a Recipe: its latest Version, Branches, tags and Fork info. Needs recipes: see.',
    { recipe_id: id, branch, servings: z.number().positive().optional().describe('scale the quantities to this many servings') },
    (a) => api('GET', `/recipes/${a.recipe_id}` + qs({ branch: a.branch, servings: a.servings })));

  tool('get_version', 'Get one past Version of a Recipe, with its full content. Needs recipes: see.',
    { recipe_id: id, version_id: id }, (a) => api('GET', `/recipes/${a.recipe_id}/versions/${a.version_id}`));

  tool('version_history', 'List a Recipe\'s Versions, newest first, with notes and authors. Needs recipes: see.',
    { recipe_id: id, branch }, (a) => api('GET', `/recipes/${a.recipe_id}/versions` + qs({ branch: a.branch })));

  tool('compare_versions', 'Show what changed between two Versions of a Recipe. Needs recipes: see.',
    { recipe_id: id, from_version_id: id, to_version_id: id },
    (a) => api('GET', `/recipes/${a.recipe_id}/compare` + qs({ from: a.from_version_id, to: a.to_version_id })));

  tool('create_recipe', 'Create a Recipe (its first Version). Needs recipes: change.', content,
    (a) => api('POST', '/recipes', a));

  tool('edit_recipe', 'Save a new Version of a Recipe with a change note. Give only the fields to change; the rest stays as in the latest Version. Needs recipes: change.',
    { recipe_id: id, note: z.string().describe('what changed and why'), branch, version_id: id.describe('version.id from the get_recipe (same branch) this edit is based on, or versionId from your last save; refused if someone saved after it'), title: content.title.optional(), servings: content.servings.optional(), ingredients: content.ingredients.optional(), steps: content.steps.optional(), prepMinutes: content.prepMinutes, cookMinutes: content.cookMinutes, notes: content.notes },
    async (a) => {
      const { recipe_id, note, branch: b, version_id, ...changes } = a;
      const cur = (await api('GET', `/recipes/${recipe_id}` + qs({ branch: b })));
      // the api hands back ids for each line; keeping them for untouched lines keeps Compare and Merge exact
      return api('PUT', `/recipes/${recipe_id}`, { branch: b, note, baseVersionId: version_id, content: { ...cur.content, ...changes } });
    });

  tool('fork_recipe', 'Fork a Recipe into your own copy. Needs recipes: change.', { recipe_id: id }, (a) => api('POST', `/recipes/${a.recipe_id}/fork`, {}));

  tool('start_branch', 'Start a Branch of a Recipe to try changes without touching the Main line. Needs recipes: change.',
    { recipe_id: id, name: z.string() }, (a) => api('POST', `/recipes/${a.recipe_id}/branches`, { name: a.name }));

  tool('merge_branch', 'Merge a Branch into the Main line. Without choices it only previews; if there are Conflicts, call again with a choice for each. Needs recipes: change to merge, recipes: see to preview.',
    { recipe_id: id, branch_id: id, commit: z.boolean().optional().describe('true to merge; false or missing previews'), note: z.string().optional(), choices },
    (a) => a.commit ? api('POST', `/recipes/${a.recipe_id}/branches/${a.branch_id}/merge`, { note: a.note ?? 'Merged branch', choices: a.choices }) : api('GET', `/recipes/${a.recipe_id}/branches/${a.branch_id}/merge`));

  tool('pull_from_original', 'Pull new Versions of the Original into a Fork. Previews unless commit is true. Needs recipes: change to pull, recipes: see to preview.',
    { recipe_id: id, commit: z.boolean().optional(), note: z.string().optional(), choices },
    (a) => a.commit ? api('POST', `/recipes/${a.recipe_id}/pull`, { note: a.note ?? 'Pulled from the original', choices: a.choices }) : api('GET', `/recipes/${a.recipe_id}/pull`));

  tool('log_cook', 'Add to the Cook log: you cooked this Recipe. Needs cooklog: change.',
    { recipe_id: id, note: z.string().describe('how it went; required'), date: z.string().optional().describe('YYYY-MM-DD, today if left out'), version_id: id.optional() },
    (a) => api('POST', `/recipes/${a.recipe_id}/cooklog`, { note: a.note, date: a.date, versionId: a.version_id }));

  tool('show_shopping_list', 'Show your shopping list. Needs shopping: see.', {}, () => api('GET', '/shopping'));

  tool('add_to_shopping_list', 'Add a Recipe (scaled to servings) to your shopping list. Needs shopping: change.',
    { recipe_id: id, servings: z.number().positive(), branch }, (a) => api('POST', '/shopping/recipes', { recipeId: a.recipe_id, servings: a.servings, branchId: a.branch }));

  tool('list_favourites', 'List your favourite Recipes. Needs favourites: see.', {}, () => api('GET', '/recipes?favourites=1'));
  tool('add_favourite', 'Favourite a Recipe. Needs favourites: change.', { recipe_id: id }, (a) => api('PUT', `/recipes/${a.recipe_id}/favourite`, {}));
  tool('remove_favourite', 'Unfavourite a Recipe. Needs favourites: change.', { recipe_id: id }, (a) => api('DELETE', `/recipes/${a.recipe_id}/favourite`));
}

export function makeServer(api: Api) {
  const server = new McpServer({ name: 'git-recipes', version: '1.0.0' });
  registerTools(server, api);
  return server;
}
