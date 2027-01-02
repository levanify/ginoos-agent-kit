import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";

const here = join(import.meta.dirname, "fixtures/stopped");
const runners = {
  Vitest: [join(import.meta.dirname, "../node_modules/vitest/vitest.mjs"), "run"],
  Node: ["--test", "--test-global-setup=../../../src/own-temp.ts", "hangs.ts"],
};
// A run in a run would report to this one.
const { NODE_TEST_CONTEXT: _, ...env } = process.env;

for (const [name, words] of Object.entries(runners))
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    test(`a run of ${name} that ${signal} stops leaves nothing behind`, async (t) => {
      const temp = await mkdtemp(join(tmpdir(), "agent-kit-testing-"));
      t.after(() => rm(temp, { recursive: true, force: true }));
      const options = { cwd: here, env: { ...env, TMPDIR: temp }, stdio: "ignore" } as const;
      const run = spawn(process.execPath, words, options);
      t.after(() => run.kill("SIGKILL"));
      const ended = once(run, "exit");
      const all = () => readdir(temp, { recursive: true });
      while (!(await all()).some((file) => file.endsWith("left"))) {
        assert.equal(run.exitCode, null, "It ended before its test began.");
        await pause(50);
      }
      run.kill(signal);
      await ended;
      // Node keeps compiled programs there.
      const left = (await all()).filter((file) => !file.startsWith("node-compile-cache"));
      assert.deepEqual(left, []);
    });
