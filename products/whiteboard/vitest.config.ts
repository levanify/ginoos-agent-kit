import { tests } from "@agent-kit/testing/vitest";

export default tests({
  unit: {
    include: ["packages/*/src/**/*.test.ts", "app/src/**/*.test.ts"],
    // Set for the tests of each night, and to write down anew what the schemas are.
    keep: ["PAIRS", "RECORD"],
  },
  failures: ["packages/server/test/failures/*.test.ts"],
  // On the page that `pnpm build` made.
  browser: ["app/e2e/*.test.ts"],
});
