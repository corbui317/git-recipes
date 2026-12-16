// Claude Desktop's way in: a local process with GIT_RECIPES_URL and GIT_RECIPES_TOKEN set.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { makeApi } from './api.ts';
import { makeServer } from './tools.ts';

const url = process.env.GIT_RECIPES_URL, token = process.env.GIT_RECIPES_TOKEN;
if (!url || !token?.startsWith('grt_')) {
  console.error('Set GIT_RECIPES_URL (e.g. http://localhost:3000) and GIT_RECIPES_TOKEN (a grt_ token from Settings).');
  process.exit(1);
}
await makeServer(makeApi(url, token)).connect(new StdioServerTransport());
