import { tests } from "@miso-agent-stack/testing/vitest";

/** What HyperFrames needs to make a film. */
const films = {
  keep: ["PRODUCER_HEADLESS_SHELL_PATH"],
  // It asks here for letters that its own fonts do not have, and goes on without an answer.
  allow: ["fonts.googleapis.com", "fonts.gstatic.com"],
};

export default tests({
  // tests/lease.test.ts takes thousands of steps in a real database, and at night many times more.
  unit: { ...films, include: ["tests/*.test.ts"], minutes: process.env.RUNS ? 55 : 10 },
  failures: { ...films, include: ["tests/failures/*.test.ts"], minutes: 10 },
  // ARTIFACTS is a folder for the pictures and the film of these.
  browser: { ...films, include: ["tests/browser/*.test.ts"], keep: [...films.keep, "ARTIFACTS"] },
  // These make whole films.
  night: { ...films, include: ["tests/night/*.test.ts"], minutes: 20 },
  clients: { ...films, include: ["tests/clients/codex.ts"], keep: [...films.keep, "CLAUDE_BIN"] },
});
