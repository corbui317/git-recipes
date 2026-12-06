import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';

// A client acts like one browser: it keeps its own session cookie.
export class Client {
  cookie = '';
  app: { fetch(r: Request): Promise<Response> };
  constructor(app: { fetch(r: Request): Promise<Response> }) {
    this.app = app;
  }
  async req(method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await this.app.fetch(
      new Request('http://test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    const text = await res.text();
    let json: any = text;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, body: json, headers: res.headers };
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b: unknown = {}) => this.req('POST', p, b);
  put = (p: string, b: unknown = {}) => this.req('PUT', p, b);
  patch = (p: string, b: unknown = {}) => this.req('PATCH', p, b);
  del = (p: string) => this.req('DELETE', p);
}

// Fresh SQLite file per call.
export function setup() {
  const app = createApp(join(mkdtempSync(join(tmpdir(), 'gr-')), 'test.db'));
  const client = () => new Client(app);
  return { app, client };
}

// Signs up the first person (the Admin) and returns their client.
export async function adminClient(t = setup()) {
  const admin = t.client();
  await admin.post('/api/signup', { name: 'admin', password: 'pw' });
  return { t, admin };
}
