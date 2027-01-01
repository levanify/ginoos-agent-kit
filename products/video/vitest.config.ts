import { tests } from "@agent-kit/testing/vitest";

const chromium = "PRODUCER_HEADLESS_SHELL_PATH";

export default tests({
  unit: { include: ["tests/*.test.ts"], keep: [chromium] },
  // ARTIFACTS is a folder for the pictures and the film of these.
  browser: { include: ["tests/browser/*.test.ts"], keep: [chromium, "ARTIFACTS"] },
  night: { include: ["tests/night/*.test.ts"], keep: [chromium] },
  clients: { include: ["tests/clients/codex.ts"], keep: [chromium, "CLAUDE_BIN"] },
});
