// The only code that talks to Git Recipes: /api/token/* with a grt_ bearer token. `send` is injectable so tests run an in-process api.
export type Send = (req: Request) => Promise<Response>;

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export type Api = (method: string, path: string, body?: unknown) => Promise<any>;

export function makeApi(baseUrl: string, token: string, send: Send = fetch, clientIp?: string): Api {
  const base = baseUrl.replace(/\/+$/, '');
  return async (method, path, body) => {
    let res: Response;
    try {
      res = await send(new Request(`${base}/api/token${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(clientIp ? { 'x-forwarded-for': clientIp } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }));
    } catch (e: any) {
      throw new ApiError(0, `cannot reach Git Recipes at ${base}: ${e.message}`);
    }
    const text = await res.text();
    let json: any = text;
    try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const why = typeof json === 'object' && json?.error ? json.error : text.slice(0, 200) || res.statusText;
      const extra = typeof json === 'object' && json?.conflicts ? ` Conflicts: ${JSON.stringify(json.conflicts)}` : '';
      throw new ApiError(res.status, res.status === 401 ? `the token was refused (${why})` : `${why}${extra}`);
    }
    return json;
  };
}
