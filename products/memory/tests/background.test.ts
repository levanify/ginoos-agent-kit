/** The work in the background goes on, whatever breaks in one round and whoever never answers. */
import { afterEach, beforeEach, it, vi } from "vitest";
import type { Distiller, Embedder, Reranker } from "../src/core/models.js";
import { fact, openTest, scripted, topics } from "./helpers.js";

const silent = () => new Promise<never>(() => {});
const turnOf = (user: string) => ({ session: "s1", turn: "1", user, assistant: "Noted." });
let t: Awaited<ReturnType<typeof openTest>>;
let log: string[];
beforeEach(() => {
  log = [];
});
afterEach(async () => {
  vi.useRealTimers();
  t.trouble.everywhere = null;
  await t.close();
});

const event = () =>
  new Promise((done) => {
    setImmediate(done);
  });
/** Time goes by, until something has happened. */
async function until(
  what: string,
  happened: () => boolean | Promise<boolean>,
  minutes: number,
): Promise<void> {
  for (let seconds = 0; seconds <= minutes * 60; seconds += 10) {
    // A real database needs real time for its answers.
    for (const from = performance.now(); performance.now() - from < 40;) {
      if (await happened()) return;
      await event();
    }
    await vi.advanceTimersByTimeAsync(10_000);
  }
  throw new Error(`Not in ${minutes} minutes: ${what}`);
}
const start = () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  t.service.startWorker((line) => log.push(line));
};
/** Somebody said this so long ago that it is read in the next round, whatever happened before. */
async function said(text: string) {
  const person = await t.person();
  await (await person.connect("claude-code")).memory.ingest([turnOf(text)]);
  await overdue();
  return { ...person, isRead: async () => (await t.service.stats(person.userId)).pending === 0 };
}
const overdue = async () => {
  await t.service.db.admin.query("update events set received_at = now() - interval '25 hours'");
  await t.service.db.admin.query("update distilling set retry_at = null");
};

it("a model that never answers is given up, and asked again in a later round", async () => {
  const model = scripted();
  let instead: typeof model.complete | null = silent;
  const distiller: Distiller = {
    name: "scripted",
    complete: (asked) => (instead ?? model.complete)(asked),
  };
  t = await openTest({ distiller });
  const ada = await said("I moved to Oslo");
  start();
  await until(
    "the log says why",
    () => log.some((line) => /scripted did not answer/.test(line)),
    6,
  );
  instead = null;
  await overdue();
  await until("it is read", ada.isRead, 2);
});

it("a model for vectors that never answers holds up no distilling, and gives its vectors later", async () => {
  let isSilent = true;
  const embedder: Embedder = {
    name: "topics",
    embed: (texts) => (isSilent ? silent() : topics.embed(texts)),
  };
  t = await openTest({ embedder, distiller: scripted({ facts: [fact("Has a dog", [1])] }) });
  const ada = await said("my dog is ill");
  start();
  await until("it is read", ada.isRead, 6);
  isSilent = false;
  await until(
    "it has its vectors",
    async () =>
      (
        await t.service.db.admin.query<{ n: number }>(
          "select count(*)::int as n from events where embedding_model is null",
        )
      ).rows[0]?.n === 0,
    6,
  );
});

it.each([
  ["an error that nobody expected", () => new TypeError("x is undefined")],
  [
    "a database that fails once",
    () => Object.assign(new Error("terminating connection"), { code: "57P01" }),
  ],
])("goes on after %s", async (_, wrong) => {
  t = await openTest({ distiller: scripted() });
  const ada = await said("I moved to Oslo");
  let failed = 0;
  t.trouble.everywhere = () => (failed++ ? null : wrong());
  start();
  await until("it failed", () => failed > 0, 1);
  await until("it is read", ada.isRead, 3);
});

it("a search is answered although the model that reads results again never says anything", async () => {
  const reranker: Reranker = { name: "silent", ready: true, score: silent };
  t = await openTest({ reranker });
  const ada = await t.person();
  for (const text of ["Has a dog", "Walks the dog at six"]) await ada.owner.remember({ text });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let found = 0;
  void ada.owner.recall({ query: "dog" }).then(({ items }) => {
    found = items.length;
  });
  await until("there is an answer", () => found === 2, 1);
});
