# Git Recipes for Claude (MCP)

The MCP server lets Claude search, read and change your recipes. It only ever talks to the API through `/api/token/*` with a `grt_` token, so it can do exactly what that token allows and nothing more.

## 1. Make a token

Settings › API tokens › New token. Pick the access for each area (Recipes, Cook log, Shopping, Favourites: off, See or Change). The token is shown once. Give Claude the least it needs: a **See** token is enough to search, read and compare.

## 2. Claude Desktop (stdio)

Needs Node 22 and this repo checked out, then `cd mcp && npm ci`. In Claude Desktop's config (Settings › Developer › Edit Config):

```json
{
  "mcpServers": {
    "git-recipes": {
      "command": "node",
      "args": ["--disable-warning=ExperimentalWarning", "/path/to/git-recipes/mcp/src/stdio.ts"],
      "env": { "GIT_RECIPES_URL": "http://100.84.52.70:3000", "GIT_RECIPES_TOKEN": "grt_..." }
    }
  }
}
```

Restart Claude Desktop. The URL is where you open the app.

## 3. Remote clients (Streamable HTTP, opt-in)

Add `COMPOSE_PROFILES=mcp` to `/opt/git-recipes/.env` (and `PUBLIC_URL`, see the deploy README) and run `docker compose up -d`. The `mcp` container then answers at `<your address>/mcp` through the web container. Clients send `Authorization: Bearer grt_...` on every request.

The server keeps no sessions, data or secrets. It checks the token with the API on every request, so revoking a token (or signing out everywhere, or changing the password) stops it at once. It refuses browser requests from any origin other than `PUBLIC_URL`, and answers only `POST`.

## Tools

| Tool | Needs |
| --- | --- |
| `search_recipes`, `list_categories`, `get_recipe`, `get_version`, `version_history`, `compare_versions` | Recipes: See (`search_recipes` with `favourites_only`: Favourites: See instead) |
| `create_recipe`, `edit_recipe` (saves a Version with a note), `fork_recipe`, `start_branch` | Recipes: Change |
| `merge_branch`, `pull_from_original` | Preview: Recipes: See. Merging or pulling: Change |
| `log_cook` | Cook log: Change |
| `show_shopping_list` / `add_to_shopping_list` | Shopping: See / Change |
| `list_favourites` / `add_favourite`, `remove_favourite` | Favourites: See / Change |

When editing, each existing Ingredient and Step keeps its `id` if it is sent back, so Comparison, Merge and Pull still match it. A Conflict choice in a Merge or Pull is `ours` (keep what the Recipe has) or `theirs` (take the incoming change). `log_cook` needs a note. `edit_recipe` needs `version_id`, the Version the edit started from (`version.id` from `get_recipe` on the same Branch, or `versionId` from your last save), and is refused if someone saved after it.

A tool the token can't use answers with an error that names the access it needs. Deleting recipes, contributors, Settings and admin actions are not available through tokens, so Claude can't do them.
