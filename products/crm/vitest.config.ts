import { tests } from "@miso-agent-stack/testing/vitest";

export default tests({
  unit: { include: ["tests/*.test.ts"], globalSetup: "tests/template.ts" },
  failures: ["tests/failures/*.test.ts"],
  browser: { include: ["tests/browser/*.test.ts"], globalSetup: "tests/template.ts" },
});
