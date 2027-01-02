import { tests } from "@miso-agent-stack/testing/vitest";

export default tests({
  unit: ["tests/*.test.ts"],
  failures: ["tests/failures/*.test.ts"],
  browser: ["tests/browser/*.test.ts"],
  // <only-template>
  // It installs the packages of a new product.
  new: { include: ["tests/new/*.test.ts"], minutes: 60, allow: ["registry.npmjs.org"] },
  // </only-template>
});
