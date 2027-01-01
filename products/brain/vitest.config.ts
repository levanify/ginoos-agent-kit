import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], globalSetup: ['../../packages/testing/src/own-temp.ts', 'tests/snapshot.ts'], testTimeout: 20_000, hookTimeout: 60_000, maxWorkers: 4 },
});
