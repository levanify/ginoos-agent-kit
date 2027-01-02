import { tests } from "@miso-agent-stack/testing/vitest";

export default tests({
  unit: { include: ["test/*.test.ts"], globalSetup: "test/template.ts" },
  failures: ["test/failures/*.test.ts"],
  browser: { include: ["test/browser/*.test.ts"], globalSetup: "test/template.ts" },
});
