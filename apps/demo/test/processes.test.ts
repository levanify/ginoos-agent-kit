import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atEnd } from "@miso-agent-stack/testing";
import { Exit, Redacted, Scope } from "effect";
import { afterAll, type TestContext, test } from "vitest";
import { freePort } from "../kit/src/ports.ts";
import { startProgram } from "../kit/src/processes.ts";
import type { Program } from "../kit/src/program.ts";
import { promised } from "./promised.ts";

const logs = mkdtempSync(join(tmpdir(), "logs-"));
afterAll(() => rmSync(logs, { recursive: true }));
/** Stopped at the end, also when the test failed. */
const newRunner = (t: TestContext) => {
  const scope = Scope.makeUnsafe("parallel");
  const stop = () => promised(Scope.close(scope, Exit.void));
  atEnd(t, stop);
  const start = (program: Program, to = logs) =>
    promised(startProgram(to, program).pipe(Scope.provide(scope)));
  return { start, stop };
};
const taken = new Set<number>();
/** A server that answers with its own environment. */
const program = async (name: string) => {
  const port = await promised(freePort(27_100, taken));
  const code = `console.log("began"); require("http").createServer((q, r) => r.end(JSON.stringify(process.env))).listen(${port}, "127.0.0.1")`;
  return {
    ...{ name, command: process.execPath, args: ["-e", code], env: { OWN: "yes" } },
    health: `http://127.0.0.1:${port}/`,
  };
};

test("a product runs until it is stopped, and does not see the keys of others", async (t) => {
  process.env.SOME_API_KEY = "for another product";
  atEnd(t, () => delete process.env.SOME_API_KEY);
  const runner = newRunner(t);
  const service = await program("first");
  await runner.start(service);
  const env = (await (await fetch(service.health)).json()) as Record<string, string>;
  assert.equal(env.OWN, "yes");
  assert.equal(env.SOME_API_KEY, undefined);
  assert.match(readFileSync(join(logs, "first.log"), "utf8"), /began/);
  await runner.stop();
  await assert.rejects(fetch(service.health));
});

test("stopping one product leaves the others running", async (t) => {
  const [one, other] = [newRunner(t), newRunner(t)];
  const [first, second] = [await program("one"), await program("other")];
  await Promise.all([one.start(first), other.start(second)]);
  await one.stop();
  await assert.rejects(fetch(first.health));
  assert.equal((await fetch(second.health)).status, 200);
});

test("a program that ends, and a port in use, are said at once", async (t) => {
  const runner = newRunner(t);
  const service = await program("ends");
  await assert.rejects(
    runner.start({ ...service, args: ["-e", "process.exit(1)"] }),
    /ends did not start\. See .*ends\.log/,
  );
  await runner.start(service);
  await assert.rejects(runner.start(service), /Something else already answers/);
});

test("a product runs on when the folder of its log is gone", async (t) => {
  const runner = newRunner(t);
  const service = await program("talks");
  const own = join(logs, "own");
  const code = service.args[1]?.replace("(q, r) =>", "(q, r) => console.log(q.url) ||") ?? "";
  await runner.start({ ...service, args: ["-e", code], hidden: Redacted.make("secret") }, own);
  rmSync(own, { recursive: true });
  assert.equal((await fetch(`${service.health}later`)).status, 200);
  const file = join(own, "talks.log");
  for (let tries = 0; !existsSync(file); tries++) {
    assert.ok(tries < 200, "Nothing is written any more.");
    await new Promise((ready) => setTimeout(ready, 50));
  }
  assert.match(readFileSync(file, "utf8"), /later/);
});

test("a key that a program prints is not in its log, also not from before", async (t) => {
  const hidden = "0123456789abcdef";
  const file = join(logs, "prints.log");
  writeFileSync(file, `Sign in with:\n  ${hidden}\n`, { mode: 0o600 });
  const { args, ...service } = await program("prints");
  const print = `console.log("Sign in with:\\n  ${hidden}"); console.error("Again: ${hidden}");`;
  const runner = newRunner(t);
  await runner.start({
    ...service,
    args: ["-e", `${print} ${args[1]}`],
    hidden: Redacted.make(hidden),
  });
  await runner.stop();
  const log = readFileSync(file, "utf8");
  assert.match(log, /Again: /);
  assert.match(log, /began/);
  assert.equal(log.includes(hidden), false);
});

test("an SDK is installed with its own settings of pnpm, and not with those of this repository", () => {
  const ours = readFileSync(join(import.meta.dirname, "../../../pnpm-workspace.yaml"), "utf8");
  const names = [...ours.matchAll(/^(\w+):/gm)]
    .map(([, name = ""]) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`))
    .filter((name) => name !== "packages");
  assert.ok(names.includes("strict_dep_builds"));
  const settings = join(import.meta.dirname, "../kit/src/settings.ts");
  const code = `import { environment } from ${JSON.stringify(settings)}; console.log(JSON.stringify(environment))`;
  const { stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    env: {
      ...{ PATH: process.env.PATH, npm_config_registry: "https://npm.example.com" },
      ...Object.fromEntries(names.map((name) => [`npm_config_${name}`, "ours"])),
    },
  });
  assert.equal(stderr, "");
  const { PATH: _, ...given } = JSON.parse(stdout);
  assert.deepEqual(given, { npm_config_registry: "https://npm.example.com" });
});
