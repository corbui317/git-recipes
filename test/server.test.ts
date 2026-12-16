import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The real node:http entry point, on a spare port with a fresh database.
async function start() {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.ts'], {
    env: { ...process.env, PORT: String(port), DB_PATH: join(mkdtempSync(join(tmpdir(), 'gr-')), 'db') }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((ok) => p.stdout.once('data', ok));
  return { port, p };
}
const raw = (port: number, text: string) => new Promise<string>((ok) => {
  const s = connect(port, '127.0.0.1', () => s.end(text));
  let out = '';
  s.on('data', (d) => (out += d)).on('close', () => ok(out)).on('error', () => ok(out));
});

test('a malformed Host header is answered, and the server stays up', async () => {
  const { port, p } = await start();
  try {
    await raw(port, 'GET /api/auth/config HTTP/1.1\r\nHost: a[b\r\nConnection: close\r\n\r\n');
    const res = await fetch(`http://127.0.0.1:${port}/api/auth/config`);
    assert.equal(res.status, 200);
  } finally { p.kill(); }
});

test('a request body over the limit gets 413', async () => {
  const { port, p } = await start();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', body: new Uint8Array(7_000_000) });
    assert.equal(res.status, 413);
  } finally { p.kill(); }
});
