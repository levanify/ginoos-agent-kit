import { tests } from "@miso-agent-stack/testing/vitest";

export default tests({
  unit: {
    include: ["packages/*/src/**/*.test.ts", "app/src/**/*.test.ts"],
    exclude: ["**/*.browser.test.ts", "**/*-killed.test.ts"],
  },
  /** The program is killed in the middle of work that nobody waits for. Slow, so it runs at night. */
  killed: {
    include: ["packages/server/src/crash/*-killed.test.ts"],
  },
  failures: ["packages/server/test/failures/*.test.ts"],
  /** Slower, and they need a browser: Chrome, or the one that CHROMIUM names. */
  browser: {
    include: ["packages/*/src/**/*.browser.test.ts", "app/src/**/*.browser.test.ts"],
  },
});
