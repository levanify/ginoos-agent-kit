/** What can happen while a request is under way: whoever asked loses their right, or the same request comes again. */
import { Database } from "@miso-agent-stack/database/effect";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { Effect, Layer } from "effect";
import { afterEach, expect, test } from "vitest";
import { crew, mcp } from "./crew.ts";
import { servicesOn } from "./effect.ts";
import { add, photo } from "./examples.testing.ts";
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

test("a hidden part that is removed twice at the same moment is removed once, and both hear so", async () => {
  const { ask, board, next } = await setUp(),
    { upload } = await ask("upload_picture", { data: photo }),
    insert = { edit: "insertPicture", id: "b_p", upload, x: 0, y: 300, width: 200 };
  await ask("edit_board", {
    ...{ board, revision: 1, says: "Photo" },
    edits: [
      { ...insert, label: "Photo", alt: "Two halves" },
      { edit: "setPicture", id: "b_p", crop: { x: 20, y: 0, width: 20, height: 20 } },
    ],
  });
  const asked = { board, revision: 2, frame: "b_p", changeId: "once" };
  let first: unknown;
  next.look = async () => {
    first = await ask("remove_hidden_part", asked);
  };
  const second = await ask("remove_hidden_part", asked);
  expect(first).toMatchObject({ revision: 3 });
  expect(second).toEqual(first);
});
