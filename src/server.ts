import { createServer } from 'node:http';
import { createApp } from './app.ts';

process.umask(0o077); // everything under data/ is owner-only
const app = createApp(process.env.DB_PATH ?? './data/git-recipes.db');
const port = Number(process.env.PORT ?? 3000);

const MAX_BODY = 6_000_000; // a 5 MB cover photo plus room; nothing else comes close
const json = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });

createServer(async (req, res) => {
  // Anything thrown here (a bad Host header, a dropped connection) must answer, never crash the process.
  const out = await (async () => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const ch of req) {
      size += ch.length;
      if (size > MAX_BODY) return json(413, 'request too big');
      chunks.push(ch);
    }
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    // Fixed origin: the Host header is client input and is never used to build URLs.
    const r = new Request(new URL(req.url ?? '/', 'http://localhost'), {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: hasBody ? Buffer.concat(chunks) : undefined,
    });
    return app.fetch(r, req.socket.remoteAddress);
  })().catch((e) => {
    console.error(e);
    return json(500, 'server error');
  });
  const headers: Record<string, string | string[]> = {};
  out.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
  const sc = out.headers.getSetCookie();
  if (sc.length) headers['set-cookie'] = sc;
  res.writeHead(out.status, headers).end(Buffer.from(await out.arrayBuffer()));
}).listen(port, () => console.log(`git-recipes on :${port}`));
