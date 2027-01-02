/** The one setup of Vitest. A product names its groups of tests in `vitest.config.ts`, and has the rest from here. */
import { defineConfig, type ViteUserConfig } from "vitest/config";
import type { Surroundings } from "./guard.ts";

export interface Group extends Surroundings {
  readonly include: readonly string[];
  readonly exclude?: readonly string[];
  /** Runs once before all of them, such as what makes a database to copy. */
  readonly globalSetup?: string;
  /** More files that run before each file of tests. */
  readonly setup?: readonly string[];
  /** Minutes for one test, if one needs more than three. */
  readonly minutes?: number;
  /** How many files run at once. */
  readonly atOnce?: number;
}
declare module "vitest" {
  interface ProvidedContext {
    surroundings: Surroundings;
  }
}

const MINUTE = 60_000;
/** A test that makes databases can take one minute on a busy computer. Random tests run many times more at night. */
const usual = process.env.RUNS ? 20 : 3;

/**
 * `export default tests({ unit: ["tests/*.test.ts"], browser: ["tests/browser/*.test.ts"] })`, and then
 * `vitest run --project unit`. Every test runs without the internet and without the settings of this computer.
 */
export const tests = (
  groups: Readonly<Record<string, readonly string[] | Group>>,
): ViteUserConfig =>
  defineConfig({
    test: {
      // A test that somebody left alone with `.only` switches off all others.
      allowOnly: false,
      projects: Object.entries(groups).map(([name, group]) => {
        const {
          include,
          exclude,
          globalSetup,
          setup = [],
          minutes = usual,
          atOnce,
          keep = [],
          allow = [],
        } = "include" in group ? group : { include: group };
        return {
          test: {
            name,
            include: [...include],
            ...(exclude && { exclude: ["**/node_modules/**", ...exclude] }),
            setupFiles: ["@miso-agent-stack/testing/setup", ...setup],
            globalSetup: [
              "@miso-agent-stack/testing/own-temp",
              ...(globalSetup ? [globalSetup] : []),
            ],
            ...(atOnce && { maxWorkers: atOnce }),
            provide: { surroundings: { keep, allow } },
            // These only end what hangs.
            testTimeout: minutes * MINUTE,
            hookTimeout: minutes * MINUTE,
            expect: { poll: { timeout: 15_000 } },
            restoreMocks: true,
            unstubEnvs: true,
            unstubGlobals: true,
          },
        };
      }),
    },
  });
