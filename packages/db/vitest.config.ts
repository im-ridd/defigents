import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // One disposable Postgres + TimescaleDB container for the whole run (see test/global-setup.ts).
    globalSetup: ['./test/global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
