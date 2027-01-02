import { tests } from "@miso-agent-stack/testing/vitest";

export default tests({
  unit: {
    include: [
      "packages/*/test/**/*.test.{ts,tsx}",
      "targets/*/test/**/*.test.ts",
      "examples/*/test/**/*.test.ts",
    ],
    exclude: ["packages/cli/test/package.test.ts", "targets/node/test/failures/*.test.ts"],
    // A folder for pictures of the share dialog.
    keep: ["SCREENSHOTS"],
  },
  // It installs the packages as somebody else does.
  installed: { include: ["packages/cli/test/package.test.ts"], allow: ["registry.npmjs.org"] },
  failures: ["targets/node/test/failures/*.test.ts"],
});
