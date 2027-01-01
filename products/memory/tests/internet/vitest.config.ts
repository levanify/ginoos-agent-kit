import { defineConfig } from "vitest/config";

/** What can only be tried with the real thing. The shared setup lets no test reach the internet, so this one is apart. */
export default defineConfig({
  test: { include: ["tests/internet/*.test.ts"], testTimeout: 600_000, allowOnly: false },
});
