import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { startProgram } from "../src/programs.ts";

/** Says who it is and who its child is. Neither ends when it is asked to. */
const STUBBORN = `
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {});
  setInterval(() => {}, 1000);
  if (process.argv[1] !== "child")
    import("node:child_process").then(({ spawn }) => {
      const child = spawn(process.execPath, ["-e", process.execArgv.at(-1), "child"], { stdio: "ignore" });
      process.stdout.write(process.pid + " " + child.pid + "\\n");
    });`;
/** A program that starts that one, and would go on for ever. */
const HOST = `
  import { startProgram } from ${JSON.stringify(import.meta.resolve("../src/programs.ts"))};
  const { child } = startProgram(process.execPath, ["-e", ${JSON.stringify(STUBBORN)}]);
  child.stdout.pipe(process.stdout);`;

const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const isWindows = process.platform === "win32" && "Windows has no groups of processes.";
async function ends(areGone: () => boolean) {
  for (let tries = 0; !areGone() && tries < 200; tries++) await pause(50);
  assert(areGone(), "Both end within ten seconds.");
}
/** Who they are, as they say it. All are ended after the test, whatever it found. */
async function saidBy(stdout: NodeJS.ReadableStream, t: { after(work: () => void): void }) {
  const [said] = await once(stdout, "data");
  const pids = String(said).trim().split(" ").map(Number);
  t.after(() => {
    for (const pid of pids.filter(isAlive)) process.kill(pid, "SIGKILL");
  });
  assert.deepEqual(pids.map(isAlive), [true, true]);
  return { areGone: () => !pids.some(isAlive) };
}

test("A program ends with all that it started", { skip: isWindows }, async (t) => {
  const { child, kill } = startProgram(process.execPath, ["-e", STUBBORN]);
  const { areGone } = await saidBy(child.stdout, t);
  kill();
  await ends(areGone);
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGKILL"] as const)
  test(`It ends too when ${signal} ends whoever started it`, { skip: isWindows }, async (t) => {
    const host = spawn(process.execPath, ["--input-type=module", "-e", HOST], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => void host.kill("SIGKILL"));
    const { areGone } = await saidBy(host.stdout, t);
    const ended = once(host, "exit");
    host.kill(signal);
    assert.deepEqual(await ended, [null, signal]);
    await ends(areGone);
  });

test("What it says and how it ended arrive, and nothing is left to wait for", async () => {
  const { child } = startProgram(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], {
    env: {},
  });
  child.stdin.end("a crane");
  const chunks: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
  const [code] = await once(child, "close");
  assert.equal(code, 0);
  assert.equal(Buffer.concat(chunks).toString(), "a crane");
});

test("One that is not there says so", async () => {
  const { child, kill } = startProgram("there-is-no-such-program", []);
  const [error] = (await once(child, "error")) as [NodeJS.ErrnoException];
  assert.equal(error.code, "ENOENT");
  kill();
});
