import { tests } from "@agent-kit/testing/vitest";

const service = process.env.DOC_PARSER_URL;

export default tests({
  unit: {
    include: ["packages/*/test/**/*.test.ts", "test/**/*.test.ts"],
    exclude: ["**/live.test.ts"],
  },
  service: {
    include: ["packages/client/test/live.test.ts"],
    keep: ["DOC_PARSER_URL", "DOC_PARSER_KEY"],
    allow: service ? [new URL(service).hostname] : [],
  },
});
