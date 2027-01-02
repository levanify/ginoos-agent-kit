import { tests } from "@agent-kit/testing/vitest";

export default tests({
  unit: ["test/*.test.ts"],
  failures: ["test/failures/*.test.ts"],
  browser: ["test/browser/*.test.ts"],
});
