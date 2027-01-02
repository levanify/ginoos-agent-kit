import { defineConfig } from "vitest/config";

const MINUTE = 60_000;
/** These only end what hangs. Random tests run many times more at night. */
const limit = (process.env.RUNS ? 20 : 5) * MINUTE;

/**
 * Not the setup of `@miso-agent-stack/testing`, because only the owner of this repository can let Mail have another package of
 * Miso Agent Stack. See AGENTS.md.
 */
export default defineConfig({
  test: {
    // A test that somebody left alone with `.only` switches off all others.
    allowOnly: false,
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/*.test.ts"],
          setupFiles: ["tests/setup.ts"],
          testTimeout: limit,
          hookTimeout: limit,
          // Each story of tests/killed.test.ts starts the program twice.
          maxConcurrency: 3,
          restoreMocks: true,
          unstubEnvs: true,
          unstubGlobals: true,
        },
      },
    ],
  },
});
