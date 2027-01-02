/** What can happen while a request is under way: whoever asked loses their right, or the same request comes again. */
import { Database } from "@agent-kit/database/effect";
import { testDatabase } from "@agent-kit/database/testing";
import { Effect, Layer } from "effect";
import { afterEach, expect, test } from "vitest";
import { crew, mcp } from "./crew.ts";
import { servicesOn } from "./effect.ts";
import { add } from "./examples.testing.ts";
import { createWhiteboard } from "./index.ts";
import { openStore } from "./store.ts";

const origin = "http://localhost:4400",
  closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

/** A board, and what happens once: before the next transaction, or after the next look at an earlier change. */
async function setUp() {
  const { url, remove } = await testDatabase(),
    store = await openStore({ database: url }),
    { people, join } = crew(origin),
    next: { transaction?: () => Promise<unknown>; look?: () => Promise<unknown> } = {};
  const now = (what: keyof typeof next) =>
    Effect.promise(async () => {
      const work = next[what];
      delete next[what];
      await work?.();
    });
  const around = Layer.effect(
    Database,
    Effect.map(Database, (db): Database["Service"] => ({
      ...db,
      transaction: (work, options) =>
        Effect.andThen(now("transaction"), db.transaction(work, options)),
      one: <T extends object>(text: string, values?: Parameters<typeof db.one>[1]) => {
        const found = db.one<T>(text, values);
        return text.includes("c.change_id = $3") ? Effect.tap(found, now("look")) : found;
      },
    })),
  ).pipe(Layer.provide(Database.layerFrom(store)));
  const settings = { origin, people },
    { app, close } = await createWhiteboard({ ...settings, database: url }, () =>
      servicesOn(around, settings),
    );
  closing.push(remove, () => store.close(), close);
  const agent = mcp(app, people.allow(join("ann").id)),
    ask = async (name: string, given: object) => (await agent.call(name, given)).structuredContent;
  const { board } = await ask("create_board", { title: "Plan" });
  await ask("edit_board", {
    ...{ board, revision: 0, says: "Set up", edits: [add("b_1", "Start")] },
  });
  return { ask, board, next, store };
}

test.for([
  ["copies a board", "duplicate_board", { title: "Mine" }],
  ["keeps a template", "save_template", { title: "Mine", frames: ["b_1"] }],
] as const)("who %s and lost the right meanwhile is refused", async ([, name, given]) => {
  const { ask, board, next, store } = await setUp();
  next.transaction = () => store.run("DELETE FROM shares");
  expect(await ask(name, { board, ...given })).toMatchObject({ refused: "not_there" });
});
