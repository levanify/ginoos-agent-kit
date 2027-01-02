import { tests } from "@miso-agent-stack/testing/vitest";

const browser = ["tests/dashboard.test.ts", "tests/panel.test.ts"];
export default tests({
  unit: {
    include: ["tests/**/*.test.ts"],
    exclude: [...browser, "tests/failures/**"],
    globalSetup: "tests/snapshot.ts",
    // Most files have a database of their own inside the process, which takes memory.
    atOnce: 4,
    keep: [
      "AGENT_BRAIN_TEST_DB",
      "AGENT_BRAIN_TEST_S3",
      "AGENT_BRAIN_TEST_S3_ENDPOINT",
      // Only whoever tests a real store has given these to the tests.
      ...(process.env.AGENT_BRAIN_TEST_S3
        ? ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_REGION"]
        : []),
    ],
  },
  browser: { include: browser, globalSetup: "tests/snapshot.ts", atOnce: 2 },
  failures: ["tests/failures/*.test.ts"],
});
