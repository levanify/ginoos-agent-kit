/** What an agent may do is looked at again together with what it does, because the user may change that while a request waits. */
import { must } from "@miso-agent-stack/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Memory } from "../src/runtime.js";
import type { ClientChange, Given } from "../src/types.js";
import { fact, openTest, scripted } from "./helpers.js";

let t: Awaited<ReturnType<typeof openTest>>;
beforeAll(async () => {
  t = await openTest();
});
afterAll(() => t.close());

const turn = { session: "s1", turn: "1", user: "I keep bees", assistant: "Done." };
interface Change {
  change: Given<ClientChange>;
  code: string;
}
/** Everything that an agent can do with a memory. */
const DOES: Record<
  string,
  (memory: Memory, it: { fact: string; turn: string }) => Promise<unknown>
> = {
  "send a turn": (memory) => memory.ingest([{ ...turn, turn: "2", user: "I keep goats" }]),
  "save a fact": (memory) => memory.remember({ text: "Keeps goats" }),
  "replace a fact": (memory, it) => memory.remember({ text: "Keeps wasps", replaces: [it.fact] }),
  "forget a fact": (memory, it) => memory.archive(it.fact),
  "start a session": (memory) => memory.brief(),
  search: (memory) => memory.recall({ query: "bees" }),
  "open a fact": (memory, it) => memory.open(it.fact),
  "open a turn": (memory, it) => memory.open(it.turn),
  "list facts": (memory) => memory.facts(),
  "list conversations": (memory) => memory.sessions(),
  "read a conversation": (memory) => memory.session("codex", "s1"),
};
const MUTED: Change = { change: { muted: true }, code: "forbidden" };
/** All that an agent does is asked again in one place. So one change is tried with everything, and the others with reading and writing. */
const MEANWHILE: [does: string, became: string, Change][] = [
  ...Object.keys(DOES).map((does): [string, string, Change] => [does, "was muted", MUTED]),
  ...["search", "replace a fact"].flatMap((does): [string, string, Change][] => [
    [does, "may read less", { change: { readSpaces: ["garden"] }, code: "conflict" }],
    [does, "writes to another space", { change: { writeSpace: "garden" }, code: "conflict" }],
  ]),
];

/** A memory with a fact and a turn, and the connection of an agent that Miso Agent Stack lets in. */
async function aMemory() {
  const { id, userId, owner } = await t.person();
  const who = await t.service.connections.forAgent(
    { person: id, organization: null },
    {
      ...{ id: "kit", name: "Kit", platform: "codex", channel: "hook" },
      ...{ scopes: ["read", "write"], delegated: true },
    },
  );
  const memory = t.service.memory(who);
  await memory.ingest([turn]);
  const saved = await memory.remember({ text: "Keeps bees" });
  const [said] = await owner.session("codex", "s1");
  const holds = async () =>
    JSON.stringify([await owner.facts(), await owner.session("codex", "s1")]);
  return {
    ...{ userId, memory: t.service.memory(who), ids: { fact: saved.id, turn: must(said).id } },
    change: (change: Given<ClientChange>) =>
      t.service.connections.update(userId, who.clientId, change),
    /** Muted ones are hidden from everybody, so this looks at it with all of them heard. */
    async holds() {
      await t.service.connections.update(userId, who.clientId, { muted: false });
      return holds();
    },
  };
}
/** Does `meanwhile` before step `at` of `work` in the database. False when it has fewer. */
async function before(at: number, userId: string, meanwhile: () => Promise<unknown>) {
  let step = 0;
  let isDone = false;
  t.trouble.inMemory = async (of) => {
    if (of !== userId || step++ !== at) return;
    isDone = true;
    await meanwhile();
  };
  return () => isDone;
}

it.each(MEANWHILE)(
  "an agent does not get to %s when it %s meanwhile",
  async (name, _, { change, code }) => {
    const does = must(DOES[name]);
    for (let at = 0; ; at++) {
      const { userId, memory, ids, holds, ...its } = await aMemory();
      const was = await holds();
      const wasBefore = await before(at, userId, () => its.change(change));
      const answer = await does(memory, ids).then(
        () => "done",
        (error: unknown) => error,
      );
      t.trouble.inMemory = null;
      if (!wasBefore()) {
        expect(answer).toBe("done");
        expect(at).toBeGreaterThan(0);
        break;
      }
      expect(answer, `before step ${at}`).toMatchObject({ code });
      expect(await holds(), `before step ${at}`).toBe(was);
    }
  },
);

it("an agent that was muted meanwhile hides nothing that others wrote", async () => {
  const p = await t.person();
  const agent = await p.connect("codex");
  const other = await p.connect("claude-code");
  const { id } = await other.memory.remember({ text: "Keeps bees" });
  for (const does of [DOES["replace a fact"], DOES["forget a fact"]]) {
    await t.service.connections.update(p.userId, agent.client.id, { muted: false });
    const memory = await agent.again();
    await before(0, p.userId, () =>
      t.service.connections.update(p.userId, agent.client.id, { muted: true }),
    );
    await expect(must(does)(memory, { fact: id, turn: "" })).rejects.toThrow(/muted/);
    t.trouble.inMemory = null;
    expect((await p.owner.open(id)).type).toBe("fact");
    expect((await p.owner.facts({ status: "active" })).total).toBe(1);
  }
});

it("what a model reads of an agent that was muted meanwhile is not kept", async () => {
  let mute = async () => {};
  const model = scripted(async () => {
    await mute();
    return { facts: [fact("Keeps wasps", [1], { replaces: [1] })] };
  });
  const own = await openTest({ distiller: model });
  try {
    const p = await own.person();
    const agent = await p.connect("codex");
    const other = await p.connect("claude-code");
    await other.memory.remember({ text: "Keeps bees" });
    await agent.memory.ingest([{ ...turn, user: "I keep wasps" }]);
    mute = async () => {
      await own.service.connections.update(p.userId, agent.client.id, { muted: true });
    };
    await own.service.distil(p.userId);
    expect((await p.owner.facts()).facts.map(({ text, status }) => [text, status])).toEqual([
      ["Keeps bees", "active"],
    ]);
    // Heard again, it is read anew.
    await own.service.connections.update(p.userId, agent.client.id, { muted: false });
    const { rows } = await own.service.db.admin.query(
      "select 1 from events where user_id = $1 and distilled_at is null",
      [p.userId],
    );
    expect(rows).toHaveLength(1);
  } finally {
    await own.close();
  }
});
