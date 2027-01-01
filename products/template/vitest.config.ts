import { tests } from "@agent-kit/testing/vitest";

export default tests({
  unit: ["tests/*.test.ts"],
  failures: ["tests/failures/*.test.ts"],
  browser: ["tests/browser/*.test.ts"],
  // <only-template>
  new: { include: ["tests/new/*.test.ts"], minutes: 60 },
  // </only-template>
});
