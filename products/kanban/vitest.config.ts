import { tests } from "@agent-kit/testing/vitest";

export default tests({ unit: ["test/*.test.ts"], browser: ["test/browser/*.test.ts"] });
