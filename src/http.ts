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

// A trimmed, non-empty note or text field.
export const noteOf = (v: unknown) => {
  if (typeof v !== 'string' || !v.trim()) throw bad('note required');
  return v.trim();
};
