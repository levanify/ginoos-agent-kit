import { tests } from "@agent-kit/testing/vitest";

const browser = ["tests/dashboard.test.ts", "tests/panel.test.ts"];
export default tests({
  unit: {
    include: ["tests/**/*.test.ts"],
    exclude: [...browser, "tests/internet/**"],
    globalSetup: "tests/template.ts",
  },
  browser: { include: browser, globalSetup: "tests/template.ts" },
});
