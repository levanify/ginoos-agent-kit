import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["failures.vitest.ts"], setupFiles: ["./vitest.setup.ts"] },
});
