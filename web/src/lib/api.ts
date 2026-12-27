// The only code that talks to the server. Everything else calls api() and gets JSON back, or an Error with the server's words.
export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown>) { super(message); this.status = status; this.data = data; }
}

export async function api<T = any>(method: string, path: string, body?: unknown, type?: string): Promise<T> {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'content-type': type ?? 'application/json' },
    body: type ? (body as Blob) : body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(data.error || r.statusText, r.status, data);
  return data as T;
}

export const coverUrl = (id: number | string, at: string) => `/api/recipes/${id}/cover?v=${at}`;
export const exportUrl = (id: number | string) => `/api/recipes/${id}/export`;
export const sharedCoverUrl = (token: string, at: string) => `/api/shared/${token}/cover?v=${at}`;
export const oidcStartUrl = '/api/auth/oidc/start';
// The cover photo as the server holds it (an imported one is shrunk after the first save).
export const fetchCover = async (id: number) => { const r = await fetch(`/api/recipes/${id}/cover`); return r.ok ? r.blob() : null; };
