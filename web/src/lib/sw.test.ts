import { expect, test } from 'vitest';
import src from '../../public/sw.js?raw';

// Runs public/sw.js against a fake browser: one cache holding "old" copies, a network that answers "new".
function worker(online = true) {
  const on: Record<string, (e: any) => void> = {};
  const stores = new Map([['shell-v1', new Map<string, Response>()]]);
  const open = async (name: string) => {
    const m = stores.get(name) ?? stores.set(name, new Map()).get(name)!;
    return { put: async (req: Request, r: Response) => void m.set(req.url, r), add: async () => {} };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (k: string) => stores.delete(k),
    match: async (req: Request) => [...stores.values()].map((m) => m.get(req.url)).find(Boolean)?.clone(),
  };
  const self = { addEventListener: (t: string, f: (e: any) => void) => { on[t] = f; }, skipWaiting: async () => {}, clients: { claim: async () => {} } };
  const fetch = async () => { if (!online) throw new Error('offline'); return new Response('new'); };
  new Function('self', 'caches', 'fetch', 'location', src)(self, caches, fetch, { origin: 'http://app' });
  const run = async (type: string, extra = {}) => {
    let done: Promise<any> = Promise.resolve();
    on[type]!({ waitUntil: (p: Promise<any>) => { done = p; }, respondWith: (p: Promise<any>) => { done = p; }, ...extra });
    return done;
  };
  const get = async (path: string) => {
    const request = new Request(`http://app${path}`);
    (await caches.open('shell-v1')).put(request, new Response('old'));
    return (await run('fetch', { request })).text();
  };
  return { get, run, stores };
}

test('only /assets/ is answered from the cache first', async () => {
  expect(await worker().get('/assets/index-abc.js')).toBe('old');
  expect(await worker().get('/favicon.svg')).toBe('new');
});

test('offline, other files still come from the cache', async () => {
  expect(await worker(false).get('/favicon.svg')).toBe('old');
});

test('a new worker clears the old cache', async () => {
  const w = worker();
  await w.run('activate');
  expect([...w.stores.keys()]).toEqual([]);
});
