import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Effect, Fiber, Layer } from "effect";
import { Database, Jobs } from "../src/effect/index.ts";
import { onlyOnce, render, STEPS } from "./crash-child.ts";
import { atEnd, isServer, newUrl, runtimeOf, titles, use } from "./effect-support.ts";

const CHILD = fileURLToPath(new URL("crash-child.ts", import.meta.url));

/** Runs a process until `isEnough`, and kills it in a way that it cannot notice. Gives what it said. */
async function killed(args: string[], isEnough: (said: string[]) => boolean, after = 0) {
  const child = spawn(process.execPath, [CHILD, ...args], { stdio: ["ignore", "pipe", "inherit"] });
  const ended = once(child, "exit");
  const said: string[] = [];
  const lines = createInterface({ input: child.stdout });
  const read = once(lines, "close");
  await new Promise<void>((enough, fail) => {
    lines.on("line", (line) => {
      said.push(line);
      if (isEnough(said)) enough();
    });
    child.once("exit", () => fail(new Error("It ended by itself")));
  });
  // oxlint-disable-next-line kit/no-real-wait -- it has to be killed at any moment, also where no line tells of it
  await pause(after);
  child.kill("SIGKILL");
  assert.deepEqual(await ended, [null, "SIGKILL"]);
  await read;
  return said;
}
const open = (t: TestContext, url: string) =>
  runtimeOf(
    t,
    Jobs.layer().pipe(
      Layer.provideMerge(Database.layer({ url, name: "crash", migrations: STEPS })),
    ),
  );
const jobs = <A, E, R>(work: (jobs: Jobs["Service"]) => Effect.Effect<A, E, R>) =>
  Effect.flatMap(Jobs, work);

const places: [string, (t: TestContext) => Promise<string>][] = [
  [
    "a folder",
    async (t) => {
      const folder = await mkdtemp(join(tmpdir(), "agent-kit-crash-"));
      atEnd(t, () => rm(folder, { recursive: true, force: true }));
      return join(folder, "data");
    },
  ],
];
if (isServer) places.push(["a server", newUrl]);

for (const [place, urlOf] of places) {
  test(`Killed in the middle of a transaction on ${place}, nothing of it is there`, async (t) => {
    const url = await urlOf(t);
    await killed(["half", url], (said) => said.includes("inside"));
    const app = await open(t, url);
    assert.deepEqual(await app.runPromise(titles), ["kept"]);
    assert.equal(await app.runPromise(jobs((all) => all.state(render, "lost"))), undefined);
  });

  test(`Killed again and again on ${place}, all that was confirmed is there, and no half`, async (t) => {
    const url = await urlOf(t);
    const confirmed: string[] = [];
    for (let round = 0; round < 5; round++) {
      const after = Math.floor(Math.random() * 60);
      const some = await killed(["many", url, `${round}`], (said) => said.length >= 20, after);
      confirmed.push(...some);
    }
    const app = await open(t, url);
    const rows = await app.runPromise(
      use((db) =>
        db.all<{ title: string; cards: number; jobs: number }>(
          `SELECT title, count(*) AS cards, (SELECT count(*) FROM agent_jobs WHERE id = title) AS jobs
           FROM cards GROUP BY title`,
        ),
      ),
    );
    assert.deepEqual(
      rows.filter(({ cards, jobs }) => cards !== 2 || jobs !== 1),
      [],
    );
    const saved = new Set(rows.map(({ title }) => title));
    assert.deepEqual(
      confirmed.filter((title) => !saved.has(title)),
      [],
    );
    // For each kill, at most the one change that was saved and not yet confirmed.
    assert(saved.size - confirmed.length <= 5);
  });

  test(`Killed in the middle of a job on ${place}, the job runs again, or is dead if that was its last try`, async (t) => {
    const url = await urlOf(t);
    await killed(["worker", url], (said) => said.includes("render") && said.includes("once"));
    const app = await open(t, url);
    const stateOf = (about: typeof render) =>
      app.runPromise(jobs((all) => all.state(about, "film")));
    assert.deepEqual([await stateOf(render), await stateOf(onlyOnce)], ["running", "running"]);
    // The half minute after which a worker counts as dead, without waiting for it.
    if (!process.env.CRASH_WAIT)
      await app.runPromise(
        use((db) =>
          db.run("UPDATE agent_jobs SET acquired_at = acquired_at - interval '1 minute'"),
        ),
      );
    const seen: string[] = [];
    const worker = (about: typeof render) =>
      Jobs.worker(about, (film, { number }) =>
        Effect.sync(() => void seen.push(`${about.name} ${film} ${number}`)),
      );
    const running = app.runFork(Layer.launch(Layer.merge(worker(render), worker(onlyOnce))));
    atEnd(t, () => app.runPromise(Fiber.interrupt(running)));
    const end = performance.now() + 50_000;
    while ((await stateOf(render)) !== "done" || (await stateOf(onlyOnce)) !== "dead") {
      assert(performance.now() < end, "It took too long");
      await pause(50);
    }
    assert.deepEqual(seen, ["render film 2"]);
    // What the first try had saved is still there.
    assert.deepEqual((await app.runPromise(titles)).sort(), ["once film 1", "render film 1"]);
  });
}
