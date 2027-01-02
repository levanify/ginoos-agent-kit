import { tests } from "@agent-kit/testing/vitest";

export default tests({
  unit: {
    include: ["packages/*/src/**/*.test.ts", "app/src/**/*.test.ts"],
    exclude: ["**/*.browser.test.ts"],
  },
  failures: ["packages/server/test/failures/*.test.ts"],
  /** Slower, and they need a browser: Chrome, or the one that CHROMIUM names. */
  browser: ["packages/*/src/**/*.browser.test.ts", "app/src/**/*.browser.test.ts"],
});
