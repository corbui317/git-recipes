// Remote MCP over Streamable HTTP, behind nginx at /mcp. Stateless: no sessions, no data, no secrets.
// Each request carries the Cook's grt_ token as a Bearer; it is checked with the api before anything runs, and passed on for every tool call.
import { createServer } from 'node:http';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ApiError, makeApi, type Send } from './api.ts';
import { makeServer } from './tools.ts';

const json = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }, { status, headers });

export function makeHandler(opts: { apiUrl: string; publicUrl?: string; send?: Send }) {
  const allowed = opts.publicUrl ? new URL(opts.publicUrl).origin : null;
  return async (req: Request): Promise<Response> => {
    // A browser page of another origin must not drive this server with a token it somehow holds; non-browser clients send no Origin.
    const origin = req.headers.get('origin');
    if (origin && origin !== allowed) return json(403, 'origin not allowed');
    if (req.method !== 'POST') return json(405, 'POST only', { allow: 'POST' }); // stateless: no SSE stream, no session to delete
    const m = /^Bearer (grt_[0-9a-f]{64})$/.exec(req.headers.get('authorization') ?? '');
    if (!m) return json(401, 'send your grt_ token as Authorization: Bearer', { 'www-authenticate': 'Bearer' });
    // The real client, as nginx saw it: passed on so the api's activity log and throttle see the caller, not this container.
    const api = makeApi(opts.apiUrl, m[1], opts.send, req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || undefined);
    try {
      await api('GET', '/me');
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) return json(502, e.message);
      return json(401, 'the token was refused', { 'www-authenticate': 'Bearer' });
    }
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await makeServer(api).connect(transport);
    return transport.handleRequest(req);
  };
}

if (import.meta.main) {
  const handle = makeHandler({ apiUrl: process.env.API_URL ?? 'http://api:3000', publicUrl: process.env.PUBLIC_URL });
  createServer(async (nreq, nres) => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of nreq) { size += c.length; if (size > 1_000_000) { nres.writeHead(413).end(); return; } chunks.push(c); }
    // The Host header is never used: a malformed one must not be able to throw here.
    let url: URL;
    try { url = new URL(nreq.url ?? '/', 'http://mcp'); } catch { nres.writeHead(400).end(); return; }
    if (url.pathname !== '/mcp') { nres.writeHead(404).end(); return; }
    const res = await handle(new Request(url, { method: nreq.method, headers: nreq.headers as Record<string, string>, body: ['GET', 'HEAD'].includes(nreq.method!) ? undefined : Buffer.concat(chunks) })).catch(() => json(500, 'server error'));
    nres.writeHead(res.status, Object.fromEntries(res.headers));
    nres.end(Buffer.from(await res.arrayBuffer()));
  }).listen(Number(process.env.PORT ?? 3000));
}
