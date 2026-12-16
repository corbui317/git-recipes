import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// In dev and in the smoke test, /api goes to a locally running api (nginx does this in the container).
const proxy = { '/api': { target: process.env.API_URL ?? 'http://127.0.0.1:3000' } };
export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
  test: { include: ['src/**/*.test.ts'] },
});
