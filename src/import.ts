import { isIP, BlockList } from 'node:net';
import { HttpError, type Ctx, type Route } from './app.ts';

export type Net = {
  fetch: typeof fetch;
  lookup: (host: string, o: { all: true }) => Promise<{ address: string }[]>;
};

const UNITS = 'kg|mg|g|ml|cl|dl|l|tsp|tbsp|teaspoons?|tablespoons?|cups?|oz|ounces?|lbs?|pounds?|cloves?|cans?|slices?|sticks?';
const FRACTIONS: Record<string, number> = { '½': .5, '¼': .25, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': .125 };
const num = (s: string) => {
  const [whole, frac] = s.trim().split(/\s+/);
  const f = (x: string) => FRACTIONS[x] ?? (x.includes('/') ? Number(x.split('/')[0]) / Number(x.split('/')[1]) : Number(x));
  return Math.round((frac ? f(whole) + f(frac) : f(whole)) * 100) / 100;
};

// Splits "1 1/2 cups flour" into amount, unit and item; anything it can't read stays as text.
export function parseIngredient(line: string) {
  const l = line.replace(/\s+/g, ' ').trim();
  const m = new RegExp(`^(\\d+(?:\\.\\d+)?(?: \\d+/\\d+| ?[½¼¾⅓⅔⅛])?|\\d+/\\d+|[½¼¾⅓⅔⅛])\\s*(?:(${UNITS})\\b\\.?)?\\s*(?:of\\s+)?(.+)$`, 'i').exec(l);
  if (m && num(m[1]) > 0) return { item: m[3], qty: num(m[1]), unit: m[2]?.toLowerCase() ?? null };
  const w = /^((?:a|an|some)?\s*(?:pinch|dash|handful|splash|knob|drizzle)(?:es)?)\s+of\s+(.+)$/i.exec(l);
  if (w) return { item: w[2], text: w[1].trim() };
  return { item: l };
}

const decode = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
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
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const)
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['::ffff:0:0:0', 96]] as const) blocked.addSubnet(net, bits, 'ipv6');
const privateAddr = (a: string) => !isIP(a) || blocked.check(a, isIP(a) === 6 ? 'ipv6' : 'ipv4');

const cap = 2_000_000;
// Fetches a page or photo for the Cook. Refuses private addresses (checked again on every redirect), and limits time and size.
export async function safeFetch(net: Net, raw: string, max = cap): Promise<{ body: Uint8Array; type: string }> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new HttpError(400, 'not a valid address'); }
  for (let hop = 0; hop < 4; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, 'only http and https addresses work');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    // shortcut: fetch looks the host up again, so DNS rebinding can slip past this check; pin the checked address in the request if the app is ever exposed beyond a household.
    const addrs = isIP(host) ? [{ address: host }] : await net.lookup(host, { all: true }).catch(() => []);
    if (!addrs.length || addrs.some((a) => privateAddr(a.address))) throw new HttpError(400, 'that address is not allowed');
    const res = await net.fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'git-recipes' } })
      .catch(() => { throw new HttpError(502, "couldn't reach that page"); });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) { url = new URL(loc, url); continue; }
    if (!res.ok) throw new HttpError(502, "couldn't load that page");
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const ch of res.body as any) {
      size += ch.length;
      if (size > max) throw new HttpError(502, 'that page is too big');
      chunks.push(ch);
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
  }],
];
