import { tests } from "@agent-kit/testing/vitest";

export default tests({
  unit: {
    include: [
      "packages/*/test/**/*.test.{ts,tsx}",
      "targets/*/test/**/*.test.ts",
      "examples/*/test/**/*.test.ts",
    ],
    // A folder for pictures of the share dialog.
    keep: ["SCREENSHOTS"],
  },
});
