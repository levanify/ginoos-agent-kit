/** The work in the background goes on, whatever breaks in one round and whoever never answers. */
import type { DocParser } from "@agent-doc-parser/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { startWorker, type Brain, type Db, type FileStore, type Models } from "../src/index.js";
import { newBrain, Scripted, testDb } from "./helpers.js";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
afterAll(() => db.close());

const silent = () => new Promise<never>(() => {});
/** A store in memory. `get` can be told to do something else. */
class Kept implements FileStore {
  name = "kept";
  files = new Map<string, Uint8Array>();
  asked: string[] = [];
  instead: ((key: string) => Promise<Uint8Array | null>) | null = null;
  put(key: string, bytes: Uint8Array) {
    this.files.set(key, bytes);
    return Promise.resolve();
  }
  get(key: string) {
    this.asked.push(key);
    return this.instead ? this.instead(key) : Promise.resolve(this.files.get(key) ?? null);
  }
  remove(key: string) {
    this.files.delete(key);
    return Promise.resolve();
  }
  removeAll() {
    return Promise.resolve();
  }
}
const parser: DocParser = {
  reads: (name) => name.endsWith(".png"),
  ready: () => Promise.resolve(true),
  parse: () => Promise.resolve({ text: "Permit PX-7731", pages: null, missing: null }),
};
const picture = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let store: Kept;
let model: Scripted;
let models: Models;
let log: string[];
let stop: (() => Promise<void>) | undefined;
beforeEach(() => {
  store = new Kept();
  model = new Scripted();
  models = { organiser: model, embedder: null, files: store, parser };
  log = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  vi.useRealTimers();
  await stop?.();
  stop = undefined;
  await db.admin.query("delete from brains");
});
const start = (on: Db = db) => {
  stop = startWorker(on, models, (line) => {
    log.push(line);
  });
};
const turn = () =>
  new Promise((done) => {
    setImmediate(done);
  });
const MINUTES = 40;
/** Time goes by, until something has happened. Ten seconds of it take 40 real milliseconds, so a slow database gets ten. */
async function until(what: string, happened: () => boolean | Promise<boolean>): Promise<void> {
  for (let seconds = 0; seconds <= MINUTES * 60; seconds += 10) {
    // A real database needs real time for its answers.
    for (const from = performance.now(); performance.now() - from < 40;) {
      if (await happened()) return;
      await turn();
    }
    await vi.advanceTimersByTimeAsync(10_000);
  }
  throw new Error(`Not in ${MINUTES} minutes: ${what}`);
}
/** What came in did so some time ago, and no wait is left from before. */
const aged = () =>
  db.admin.query("update sources set fed_at = fed_at - interval '1 hour', reading_until = null");
async function brainWith(what: "a file" | "a note", text = "Kestrel sells cranes.") {
  const { brain, caller } = await newBrain(db, models);
  if (what === "a file") await brain.feedFile("scan.png", picture);
  else await brain.feed({ key: "n", title: "Note", text });
  await aged();
  return { brain, id: caller.brain.id };
}
const isRead = async (brain: Brain) => (await brain.sources()).every((s) => !s.waiting);
const isTended = (id: string) => async () =>
  (
    await db.admin.query<{ done: boolean }>(
      "select bool_and(organised_at is not null) as done from sources where brain_id = $1",
      [id],
    )
  ).rows[0]?.done === true;

it("a file store that never answers holds up no other brain", async () => {
  store.instead = silent;
  await brainWith("a file");
  const other = await brainWith("a note");
  start();
  await until("the other brain is organised", isTended(other.id));
  expect(store.asked).toHaveLength(1);
});
it("nor does it for ever: the reason is told, and when the store answers again the file is read", async () => {
  store.instead = silent;
  const { brain } = await brainWith("a file");
  start();
  await until("the log says why", () =>
    log.some((line) => /file store.*did not answer/.test(line)),
  );
  store.instead = null;
  await aged();
  await until("the file is read", () => isRead(brain));
});
it("a store that is silent is not asked for every file of a brain in turn", async () => {
  store.instead = silent;
  const { brain } = await brainWith("a file");
  for (let i = 0; i < 20; i++)
    await brain.feedFile(`scan ${i}.png`, new Uint8Array([...picture, i]));
  await aged();
  const tended = brain.tend();
  await until(
    "it was given up",
    () =>
      store.asked.length > 0 && Promise.race([tended.then(() => true), turn().then(() => false)]),
  );
  expect(await tended).toMatchObject({
    read: 0,
    notRead: expect.stringMatching(/did not answer/) as string,
  });
  expect(store.asked.length).toBeLessThanOrEqual(8);
});
it("a model that never answers about one brain holds up no other", async () => {
  await brainWith("a note", "Heron sells boats.");
  const other = await brainWith("a note");
  let isAsked = false;
  models.organiser = {
    name: "slow",
    complete: (input) => {
      // Both are organised at once, and either can come first.
      if (!input.user.includes("Heron")) return model.complete(input);
      isAsked = true;
      return silent();
    },
  };
  start();
  await until("the model is asked about the first brain", () => isAsked);
  await until("the other brain is organised", isTended(other.id));
  // And not because the model was given up, which takes ten minutes.
  expect(log.filter((line) => line.includes("did not answer"))).toEqual([]);
});
it.each<[string, () => Promise<never>]>([
  ["a model that is down", () => Promise.reject(new Error("fetch failed"))],
  ["a model that never answers", silent],
])("after %s the next round runs", async (_, instead) => {
  const { id } = await brainWith("a note");
  let asked = 0;
  models.organiser = {
    name: "broken",
    complete: () => {
      asked++;
      return instead();
    },
  };
  start();
  await until("the model is asked", () => asked > 0);
  await until("the log says it", () => log.some((line) => line.startsWith(id)));
  models.organiser = model;
  const other = await brainWith("a note");
  await until("both are organised", async () => {
    // The pause after a failure is real time, and a model that was asked before can still fail now.
    await db.admin.query("update brains set retry_at = null where retry_at is not null");
    return (await isTended(id)()) && (await isTended(other.id)());
  });
});
it("after an error that nobody expected in the round itself, too", async () => {
  const { id } = await brainWith("a note");
  let broke = 0;
  Object.defineProperty(models, "embedder", {
    get: () => {
      if (!broke++) throw new TypeError("x is not a function");
      return null;
    },
  });
  start();
  await until("the note is organised", isTended(id));
  expect(broke).toBeGreaterThan(1);
});
it("after a database that fails once the next round runs", async () => {
  const { id } = await brainWith("a note");
  let failed = 0;
  start({
    ...db,
    admin: {
      query: (text, params) =>
        !failed && /from brains b left join/.test(text)
          ? (failed++, Promise.reject(new Error("The disk is full.")))
          : db.admin.query(text, params),
    },
  });
  await until("the note is organised", isTended(id));
  expect(failed).toBe(1);
  expect(log[0]).toMatch("The disk is full.");
});
