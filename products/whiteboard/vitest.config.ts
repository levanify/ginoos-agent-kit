import { tests } from "@miso-agent-stack/testing/vitest";

export default tests({
  unit: {
    include: ["packages/*/src/**/*.test.ts", "app/src/**/*.test.ts"],
    // Set for the tests of each night.
    keep: ["PAIRS"],
  },
  failures: ["packages/server/test/failures/*.test.ts"],
  // On the page that `pnpm build` made.
  browser: ["app/e2e/*.test.ts"],
});
