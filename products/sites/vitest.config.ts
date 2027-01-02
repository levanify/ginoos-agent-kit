import { tests } from "@miso-agent-stack/testing/vitest";

export default tests({
  unit: {
    include: ["packages/*/test/**/*.test.ts", "targets/*/test/**/*.test.ts"],
    exclude: ["targets/node/test/failures/*.test.ts"],
    globalSetup: "packages/cli/test/build.ts",
    // Another Node for the commands, as `nightly:oldest-node` gives it.
    keep: ["CLI_NODE"],
  },
  failures: {
    include: ["targets/node/test/failures/*.test.ts"],
    globalSetup: "targets/node/test/failures/build.ts",
  },
});
