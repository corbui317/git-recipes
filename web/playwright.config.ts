import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The smoke test runs the real api (a throwaway database) behind the built app. Build first: npm run build.
const data = mkdtempSync(join(tmpdir(), 'gr-e2e-'));
export default defineConfig({
  testDir: 'e2e',
  workers: 1, // every spec shares the one server and its database
  use: { baseURL: 'http://127.0.0.1:4173', launchOptions: { executablePath: process.env.PW_CHROMIUM || undefined } },
  webServer: [
    { command: 'node --disable-warning=ExperimentalWarning src/server.ts', cwd: '..', port: 3100, env: { PORT: '3100', DB_PATH: join(data, 'e2e.db') } },
    { command: 'npx vite preview --host 127.0.0.1 --port 4173', port: 4173, env: { API_URL: 'http://127.0.0.1:3100' } },
  ],
});
