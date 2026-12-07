import { createServer } from 'node:http';
import { createApp } from './app.ts';

const app = createApp(process.env.DB_PATH ?? './data/git-recipes.db');
const port = Number(process.env.PORT ?? 3000);

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const ch of req) chunks.push(ch);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const r = new Request(`http://${req.headers.host}${req.url}`, {
    method: req.method,
    headers: req.headers as Record<string, string>,
    body: hasBody ? Buffer.concat(chunks) : undefined,
  });
  const out = await app.fetch(r).catch((e) => {
    console.error(e);
    return new Response('{"error":"server error"}', { status: 500 });
  });
  const headers: Record<string, string | string[]> = {};
  out.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
  const sc = out.headers.getSetCookie();
  if (sc.length) headers['set-cookie'] = sc;
  res.writeHead(out.status, headers).end(Buffer.from(await out.arrayBuffer()));
}).listen(port, () => console.log(`git-recipes on :${port}`));
