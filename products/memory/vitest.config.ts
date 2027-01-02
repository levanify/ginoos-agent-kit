import { tests } from "@miso-agent-stack/testing/vitest";

const browser = ["tests/dashboard.test.ts", "tests/panel.test.ts"];
export default tests({
  unit: {
    include: ["tests/**/*.test.ts"],
    exclude: [...browser, "tests/internet/**", "tests/failures/**"],
    globalSetup: "tests/template.ts",
  },
  browser: { include: browser, globalSetup: "tests/template.ts" },
  failures: ["tests/failures/*.test.ts"],
  internet: {
    include: ["tests/internet/*.test.ts"],
    // Where the reranker and its runtime come from. Hugging Face sends whoever asks for a big file on to one of its `cdn`.
    allow: ["huggingface.co", "us.aws.cdn.hf.co", "us.gcp.cdn.hf.co", "registry.npmjs.org"],
    minutes: 10,
  },
});
