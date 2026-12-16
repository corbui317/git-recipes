export class HttpError extends Error {
  status: number;
  data: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export const bad = (m: string) => new HttpError(400, m);

// Length limits, so no Cook can grow storage without bound.
export const LIMIT = { name: 40, title: 200, tag: 30, tags: 20, category: 40, notes: 10_000, step: 2_000, lines: 200, item: 200, shopping: 200, change: 500, logNote: 2_000 };

// A trimmed string of 1..max characters.
export const text = (v: unknown, max: number, what: string) => {
  if (typeof v !== 'string' || !v.trim()) throw bad(`${what} required`);
  if (v.trim().length > max) throw bad(`${what} must be at most ${max} characters`);
  return v.trim();
};

// A trimmed, non-empty note or text field.
export const noteOf = (v: unknown, max = LIMIT.logNote) => text(v, max, 'note');
