import { isIP, BlockList } from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookupCb } from 'node:dns';
import { Readable } from 'node:stream';
import type { Ctx, Route } from './app.ts';
import { HttpError } from './http.ts';

export type Net = {
  fetch: typeof fetch;
  importFetch: typeof fetch; // the importer's own fetch: checks every address at the socket

  lookup: (host: string, o: { all: true }) => Promise<{ address: string }[]>;
};

const UNITS = 'kg|mg|g|ml|cl|dl|l|tsp|tbsp|teaspoons?|tablespoons?|cups?|oz|ounces?|lbs?|pounds?|cloves?|cans?|slices?|sticks?';
const FRACTIONS: Record<string, number> = { '½': .5, '¼': .25, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': .125 };
// One written amount: "1 1/2", "1½", "1/2", "1,5". A comma takes one or two digits, so "1,500" isn't guessed at.
const NUM = String.raw`(?:(?:\d+ \d+/\d+|\d+ ?[½¼¾⅓⅔⅛]|\d+/\d+|\d+\.\d+|\d+,\d{1,2}|\d+(?! ?(?:\d+/|[½¼¾⅓⅔⅛]))|[½¼¾⅓⅔⅛])(?![\d/⁄]|[.,]\d))`;
const UNIT = String.raw`(?:\s*(?:${UNITS})\b\.?)`;
const REST = String.raw`\s*(?:of\s+)?(.+)$`;
const RANGE = new RegExp(String.raw`^(${NUM}${UNIT}?(?:\s*[-–—]\s*|\s+to\s+)${NUM}${UNIT}?)(?!-[a-z])${REST}`, 'i');
const SINGLE = new RegExp(String.raw`^(${NUM})(?!\s*[-–—/⁄]|\s+to\s+[\d½¼¾⅓⅔⅛])(${UNIT})?${REST}`, 'i');
const num = (s: string) => Math.round(s.match(/\d+\/\d+|\d+(?:[.,]\d+)?|\S/g)!.reduce((sum, p) => {
  const [a, b] = p.split('/');
  return sum + (FRACTIONS[p] ?? Number(a.replace(',', '.')) / Number(b ?? 1));
}, 0) * 100) / 100;

// Splits "1 1/2 cups flour" into amount, unit and item; anything it can't read stays as text.
export function parseIngredient(line: string) {
  const l = line.replace(/⁄/g, '/').replace(/\s+/g, ' ').trim();
  const r = RANGE.exec(l);
  if (r) return { item: r[2], text: r[1] };
  const m = SINGLE.exec(l);
  const qty = m ? num(m[1]) : 0;
  // "500g/1lb" is two amounts, so the line stays whole.
  if (m && qty > 0 && Number.isFinite(qty) && !/^[/⁄]/.test(m[3])) return { item: m[3], qty, unit: m[2]?.replace(/[\s.]/g, '').toLowerCase() ?? null };
  const w = /^((?:a|an|some)?\s*(?:pinch|dash|handful|splash|knob|drizzle)(?:es)?)\s+of\s+(.+)$/i.exec(l);
  if (w) return { item: w[2], text: w[1].trim() };
  return { item: l };
}

const codePoint = (n: number) => (n <= 0x10ffff ? String.fromCodePoint(n) : '');
const decode = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => codePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => codePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const str = (v: any): string => decode(String(v ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

const findRecipe = (n: any): any => {
  if (Array.isArray(n)) { for (const x of n) { const r = findRecipe(x); if (r) return r; } return null; }
  if (!n || typeof n !== 'object') return null;
  if ([n['@type']].flat().includes('Recipe')) return n;
  return findRecipe(n['@graph']);
};
const duration = (v: any) => {
  const m = /^P(?:\d+D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(v ?? ''));
  const t = m ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : 0;
  return t > 0 ? t : null;
};
const stepTexts = (v: any): string[] =>
  typeof v === 'string' ? v.split(/\n+/).map(str).filter(Boolean)
  : Array.isArray(v) ? v.flatMap(stepTexts)
  : v?.itemListElement ? stepTexts(v.itemListElement)
  : v?.text ? [str(v.text)] : [];
const imageOf = (v: any): string | null => (typeof v === 'string' ? v : Array.isArray(v) ? imageOf(v[0]) : v?.url ? String(v.url) : null);

// Reads schema.org Recipe data embedded as JSON-LD; returns null when the page has none.
export function recipeFromHtml(html: string) {
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: any;
    try { data = JSON.parse(m[1]); } catch { continue; }
    const r = findRecipe(data);
    if (!r?.name) continue;
    const yieldNum = /\d+/.exec([r.recipeYield].flat().join(' '));
    return {
      content: {
        title: str(r.name),
        ingredients: [r.recipeIngredient ?? []].flat().map(str).filter(Boolean).map(parseIngredient),
        steps: stepTexts(r.recipeInstructions).map((text) => ({ text })),
        prepMinutes: duration(r.prepTime), cookMinutes: duration(r.cookTime),
        servings: yieldNum ? Number(yieldNum[0]) || 4 : 4, notes: '',
      },
      imageUrl: imageOf(r.image),
    };
  }
  return null;
}

// BlockList also matches IPv4-mapped IPv6 (::ffff:7f00:1) against the IPv4 ranges.
const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3],
  ['198.18.0.0', 15], ['192.0.0.0', 24], ['192.0.2.0', 24]] as const)
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['::ffff:0:0:0', 96], ['64:ff9b::', 96], ['2002::', 16]] as const) blocked.addSubnet(net, bits, 'ipv6');
export const privateAddr = (a: string) => !isIP(a) || blocked.check(a, isIP(a) === 6 ? 'ipv6' : 'ipv4');

// The lookup hook of node:http(s): the address the socket will connect to is the one checked, so DNS rebinding can't slip past.
export const guardedLookup = (resolve: typeof dnsLookupCb = dnsLookupCb) => (host: string, opts: any, cb: any) =>
  resolve(host, { ...opts, all: true }, (err, addrs: any) => {
    if (err) return cb(err);
    if (!addrs.length || addrs.some((a: any) => privateAddr(a.address))) return cb(new Error('that address is not allowed'));
    return opts.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
  });

// A fetch for the importer only (OIDC discovery may legitimately talk to a LAN address). Never follows redirects: safeFetch does, re-checking each.
export const guardedFetch = ((input: any, init: any = {}) => new Promise((ok, no) => {
  const url = new URL(String(input));
  const req = (url.protocol === 'https:' ? https : http).request(url, { headers: init.headers, lookup: guardedLookup() as any, signal: init.signal }, (res) => {
    const headers = new Headers();
    for (const [k, v] of Object.entries(res.headers)) if (v != null) headers.set(k, [v].flat().join(', '));
    ok(new Response([204, 205, 304].includes(res.statusCode!) ? null : (Readable.toWeb(res) as any), { status: res.statusCode, headers }));
  });
  req.on('error', no).end();
})) as typeof fetch;

const cap = 2_000_000;
// Fetches a page or photo for the Cook. Refuses private addresses (checked again on every redirect), and limits time and size.
export async function safeFetch(net: Net, raw: string, max = cap): Promise<{ body: Uint8Array; type: string }> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new HttpError(400, 'not a valid address'); }
  for (let hop = 0; hop < 4; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, 'only http and https addresses work');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    // The real importFetch checks again at the socket (guardedLookup); this early check also covers a fake fetch and IP literals.
    const addrs = isIP(host) ? [{ address: host }] : await net.lookup(host, { all: true }).catch(() => []);
    if (!addrs.length || addrs.some((a) => privateAddr(a.address))) throw new HttpError(400, 'that address is not allowed');
    const res = await net.importFetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'git-recipes' } })
      .catch(() => { throw new HttpError(502, "couldn't reach that page"); });
    const loc = res.headers.get('location');
    const failed = new HttpError(502, "couldn't load that page");
    if (res.status >= 300 && res.status < 400 && loc) {
      if (!URL.canParse(loc, url)) throw failed;
      url = new URL(loc, url); continue;
    }
    if (!res.ok || !res.body) throw failed;
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const ch of res.body as any) {
        size += ch.length;
        if (size > max) throw new HttpError(502, 'that page is too big');
        chunks.push(ch);
      }
    } catch (e) {
      throw e instanceof HttpError ? e : failed;
    }
    return { body: Buffer.concat(chunks), type: res.headers.get('content-type') ?? '' };
  }
  throw new HttpError(502, 'too many redirects');
}

export const importRoutes: Route[] = [
  ['POST', /^\/api\/import$/, async (c: Ctx) => {
    if (typeof c.body.url !== 'string') throw new HttpError(400, 'url required');
    const { body } = await safeFetch(c.net, c.body.url);
    const found = recipeFromHtml(new TextDecoder().decode(body));
    if (!found) throw new HttpError(422, "Couldn't read a recipe from this page");
    return { ...found, source: c.body.url };
  }, { token: { area: 'recipes', level: 'change' } }],
];
