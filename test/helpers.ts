import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';

// A client acts like one browser: it keeps its own session cookie.
export class Client {
  jar = new Map<string, string>();
  get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  app: { fetch(r: Request): Promise<Response> };
  constructor(app: { fetch(r: Request): Promise<Response> }) {
    this.app = app;
  }
  async req(method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' };
    if (this.cookie) headers.cookie = this.cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await this.app.fetch(
      new Request('http://test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    for (const set of res.headers.getSetCookie()) {
      const [k, v] = set.split(';')[0].split('=');
      if (v) this.jar.set(k, v); else this.jar.delete(k);
    }
    const text = await res.text();
    let json: any = text;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, body: json, headers: res.headers };
  }
  async putImage(path: string, bytes: Uint8Array<ArrayBuffer>, type = 'image/jpeg') {
    const res = await this.app.fetch(new Request('http://test' + path, { method: 'PUT', headers: { cookie: this.cookie, 'content-type': type, 'sec-fetch-site': 'same-origin' }, body: bytes }));
    return { status: res.status };
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b: unknown = {}) => this.req('POST', p, b);
  put = (p: string, b: unknown = {}) => this.req('PUT', p, b);
  patch = (p: string, b: unknown = {}) => this.req('PATCH', p, b);
  del = (p: string) => this.req('DELETE', p);
}

// Fresh SQLite file per call.
export function setup(net: Parameters<typeof createApp>[1] = {}, env: Record<string, string> = {}) {
  const app = createApp(join(mkdtempSync(join(tmpdir(), 'gr-')), 'test.db'), net, env);
  const client = () => new Client(app);
  return { app, client };
}

// Signs up the first person (the Admin) and returns their client.
export async function adminClient(t: ReturnType<typeof setup> = setup()) {
  const admin = t.client();
  await admin.post('/api/signup', { name: 'admin', password: 'pw-good-pass1' });
  return { t, admin };
}

export const pancakes = () => ({
  title: 'Pancakes',
  ingredients: [
    { item: 'flour', qty: 200, unit: 'g' },
    { item: 'butter', qty: 2, unit: 'tbsp' },
    { item: 'salt', text: 'a pinch' },
  ],
  steps: [{ text: 'Mix' }, { text: 'Fry' }],
  prepMinutes: 10,
  cookMinutes: 15,
  servings: 4,
  notes: 'Use oat milk if needed',
});

export async function cookClient(t: any, admin: any, name: string) {
  const { body } = await admin.post('/api/invites');
  const c = t.client();
  const r = await c.post('/api/signup', { name, password: 'pw-good-pass1', invite: body.token });
  c.id = r.body.id;
  return c;
}


export const jpeg = (n = 10) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(n).fill(1)]);
