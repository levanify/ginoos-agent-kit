/**
 * The lint rules of Miso Agent Stack that no linter has. oxlint loads this file as it is.
 * `.oxlintrc.json` at the top switches them on, and the map in standard.json says for which folders they do not hold.
 */
import * as effect from "./effect-rules.ts";
import { imports } from "./imports.ts";
import * as tests from "./test-rules.ts";
import type { Rule } from "./tree.ts";

/** Each with tests of good and bad code in tests/lint.test.ts. */
export const rules: Readonly<Record<string, Rule>> = {
  "full-effect-names": effect.fullEffectNames,
  imports,
  "keep-cause": effect.keepCause,
  "no-catch-all": effect.noCatchAll,
  "no-clock-in-rules": effect.noClockInRules,
  "no-database-die": effect.noDatabaseDie,
  "no-detached-work": effect.noDetachedWork,
  "no-dying-loop": effect.noDyingLoop,
  "no-effect-promise": effect.noEffectPromise,
  "no-endless-retry": effect.noEndlessRetry,
  "no-json-parse": effect.noJsonParse,
  "no-or-die": effect.noOrDie,
  "no-promise-lock": effect.noPromiseLock,
  "no-real-clock": tests.noRealClock,
  "no-real-wait": tests.noRealWait,
  "no-replaced-modules": tests.noReplacedModules,
  "no-run": effect.noRun,
  "no-throw": effect.noThrow,
  "no-throw-in-rules": effect.noThrowInRules,
};
export default { meta: { name: "kit" }, rules };
