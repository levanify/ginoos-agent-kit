import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type HarnessEvent,
  isLogEvent,
  type LogEventBody,
  memoryStore,
  type Store,
} from "../src/index.ts";
import { completed, echo, engineWith, fakeHarness, me, passing, until } from "./fake.ts";

/** A database on a server answers late, in another order than it was asked, and sometimes not at all. */

const claude = { model: "claude-opus-5-6" };
const seqs = (events: HarnessEvent[]) => events.filter(isLogEvent).map(({ seq }) => seq);

/** Saves the first event that matches, and then loses the answer. */
function losingAnswerOf(matches: (body: LogEventBody) => boolean): Store {
  const store = memoryStore();
  let lost = false;
  return {
    ...store,
    async append(conversationId, turnId, body) {
      const event = await store.append(conversationId, turnId, body);
      if (lost || !matches(body)) return event;
      lost = true;
      throw new Error("Connection terminated unexpectedly");
    },
  };
}

it.each([
  ["the end of the turn", "turn.ended", "completed"],
  ["the message", "user", "failed"],
  ["something else", "assistant", "failed"],
] as const)(
  "misses and doubles nothing when %s was saved and the answer got lost",
  async (_, what, status) => {
    const { harness } = echo();
    const store = losingAnswerOf((body) =>
      body.type === "item.completed" && body.item.type === "message"
        ? body.item.role === what
        : body.type === what,
    );
    const { engine } = engineWith([harness], {}, { store });
    const { id } = await engine.createConversation(me);
    const following = until(engine, id, "turn.ended");
    const sent = engine.send(id, { ...claude, text: "hi" });
    // Nobody can say that the message is saved, so it is not accepted.
    if (what === "user") await expect(sent).rejects.toThrow(/terminated/);
    else await sent;
    const seen = await following;
    await engine.idle(id);
    const log = await store.readLog(id, 0);
    expect(log.filter((event) => event.type === "turn.ended")).toHaveLength(1);
    expect(log.at(-1)).toMatchObject({ type: "turn.ended", result: { status } });
    expect(seqs(seen)).toEqual(log.map(({ seq }) => seq));
  },
);

describe("a conversation with an ID that its owner chose", () => {
  const id = "0b7f9a52-3c1e-4d55-9f0a-6a1d2c3b4e5f";
  const ben = { ...me, owner: "ben", person: "ben" };

  it("is there once when it was saved and the answer got lost", async () => {
    const store = memoryStore();
    const createConversation = vi.fn<Store["createConversation"]>(async (conversation) => {
      await store.createConversation(conversation);
      throw new Error("Connection terminated unexpectedly");
    });
    const { engine } = engineWith([], {}, { store: { ...store, createConversation } });
    await expect(engine.createConversation(me, { title: "Plans" }, id)).resolves.toMatchObject({
      ...{ id, title: "Plans" },
    });
    // Whoever did not hear that asks again.
    await expect(engine.createConversation(me, { title: "Plans" }, id)).resolves.toMatchObject({
      id,
    });
    expect(createConversation).toHaveBeenCalledTimes(1);
    expect(await engine.listConversations(["me"])).toHaveLength(1);
  });

  it("is for nobody else, and fails when nothing was saved", async () => {
    const store = memoryStore();
    const { engine } = engineWith([], {}, { store });
    await engine.createConversation(me, {}, id);
    await expect(engine.createConversation(ben, {}, id)).rejects.toMatchObject({
      code: "conflict",
    });
    const lost = async () => Promise.reject(new Error("Connection terminated unexpectedly"));
    const other = engineWith([], {}, { store: { ...memoryStore(), createConversation: lost } });
    await expect(other.engine.createConversation(me, {}, id)).rejects.toThrow(/terminated/);
  });
});

describe("a message with an ID that its sender chose", () => {
  const message = { id: "0b7f9a52-3c1e-4d55-9f0a-6a1d2c3b4e5f", ...claude, text: "pay Ada" };

  it("is said once when it was saved and the answer got lost", async () => {
    const { harness, log } = echo();
    const store = losingAnswerOf((body) => body.type === "item.completed");
    const { engine } = engineWith([harness], {}, { store });
    const { id } = await engine.createConversation(me);
    await expect(engine.send(id, message)).rejects.toThrow(/terminated/);
    await engine.idle(id);
    const saved = (await store.readLog(id, 0)).find(({ type }) => type === "item.completed");
    expect(saved).toMatchObject({ item: { id: message.id, text: "pay Ada" } });
    await expect(engine.send(id, message)).resolves.toEqual({ turnId: saved?.turnId });
    await engine.idle(id);
    expect(log.prompts).toEqual([]);
    expect((await store.readLog(id, 0)).filter(({ type }) => type === "turn.started")).toHaveLength(
      1,
    );
  });

  it("is said once when it is sent three times while its turn is prepared and runs", async () => {
    let end = () => {};
    const isOver = new Promise<void>((resolve) => {
      end = resolve;
    });
    const { harness, log } = fakeHarness("claude", async () => {
      await isOver;
      return completed;
    });
    const { engine } = engineWith([harness]);
    const { id } = await engine.createConversation(me);
    const [first, second] = await Promise.all([engine.send(id, message), engine.send(id, message)]);
    expect(second).toEqual(first);
    await vi.waitFor(() => expect(log.prompts).toHaveLength(1));
    await expect(engine.send(id, message)).resolves.toEqual(first);
    const other = { ...message, id: "1c8f9a52-3c1e-4d55-9f0a-6a1d2c3b4e5f" };
    await expect(engine.send(id, other)).rejects.toMatchObject({ code: "conflict" });
    end();
    await engine.idle(id);
    // Also later, when another one runs.
    await engine.send(id, other);
    await expect(engine.send(id, message)).resolves.toEqual(first);
    await engine.idle(id);
    expect(log.prompts).toHaveLength(2);
  });
});

it.each([
  ["was not saved", false],
  ["was saved and nobody heard", true],
] as const)(
  "tells whoever answers a request that this %s, and resolves it once",
  async (_, isSaved) => {
    const store = memoryStore();
    let isLost = false;
    const append: Store["append"] = async (conversationId, turnId, body) => {
      if (body.type !== "request.resolved" || isLost)
        return store.append(conversationId, turnId, body);
      isLost = true;
      if (isSaved) await store.append(conversationId, turnId, body);
      throw new Error("Connection terminated unexpectedly");
    };
    const ran: boolean[] = [];
    const { harness } = fakeHarness("claude", async (_, turn) => {
      ran.push(await turn.approve({ kind: "mcp", name: "add", server: "office" }));
      return completed;
    });
    const { engine } = engineWith([harness], {}, { store: { ...store, append } });
    const { id } = await engine.createConversation(me);
    await engine.send(id, { ...claude, text: "hi" });
    const asked = (await until(engine, id, "request.opened")).at(-1);
    const request = asked?.type === "request.opened" ? asked.request.id : "";
    const answered = engine.answer(id, request, { type: "approval", decision: "allow" });
    await expect(answered).rejects.toMatchObject({
      ...{ code: "upstream", message: expect.stringContaining("may have been saved") },
    });
    await engine.idle(id);
    expect(ran).toEqual([]);
    const log = await store.readLog(id, 0);
    expect(log.filter(({ type }) => type === "request.resolved")).toMatchObject([
      { requestId: request, outcome: isSaved ? "allowed" : "cancelled" },
    ]);
    expect(log.at(-1)).toMatchObject({ type: "turn.ended", result: { status: "failed" } });
  },
);

it("does one change of a conversation after the other, and then a message", async () => {
  const store = memoryStore();
  let goOn = () => {};
  const isLate = new Promise<void>((resolve) => {
    goOn = resolve;
  });
  const updateConversation: Store["updateConversation"] = async (...change) => {
    await isLate;
    return store.updateConversation(...change);
  };
  const { engine } = engineWith([echo().harness], {}, { store: { ...store, updateConversation } });
  const { id } = await engine.createConversation(me);
  const all = Promise.all([
    engine.updateConversation(id, { title: "Plans" }),
    engine.updateConversation(id, { instructions: "Be brief." }),
    engine.send(id, { ...claude, text: "hi" }),
  ]);
  goOn();
  expect(await all).toHaveLength(3);
  const both = { title: "Plans", instructions: "Be brief." };
  expect(await engine.getConversation(id)).toMatchObject(both);
  await engine.idle(id);
});

/** Asks for as many commands at once as it is told. */
const asking = (count: number) =>
  fakeHarness("claude", async (_, turn) => {
    const call = (index: number) =>
      turn.approve({ kind: "mcp", name: `tool-${index}`, server: "office", input: {} });
    await Promise.all(Array.from({ length: count }, (_, index) => call(index)));
    return completed;
  }).harness;

/** Whose changes of what is allowed take as long as `waits` says, one after the other. */
function slowToAllow(waits: number[]): Store {
  const store = memoryStore();
  return {
    ...store,
    async updateConversation(id, change) {
      if (change.allowed?.length)
        await new Promise((resolve) => setTimeout(resolve, waits.shift() ?? 0));
      await store.updateConversation(id, change);
    },
  };
}

async function allowAll(
  engine: ReturnType<typeof engineWith>["engine"],
  id: string,
  count: number,
) {
  await engine.send(id, { ...claude, text: "go" });
  const requests: string[] = [];
  for await (const event of engine.events(id)) {
    if (event.type === "request.opened") requests.push(event.request.id);
    if (requests.length === count) break;
  }
  const always = { type: "approval", decision: "allow_always" } as const;
  const answers: Promise<void>[] = [];
  for (const request of requests) {
    answers.push(engine.answer(id, request, always));
    await vi.advanceTimersByTimeAsync(5);
  }
  return answers;
}

describe("a store that takes its time", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));

  it("remembers all that was allowed shortly after each other, whichever is saved first", async () => {
    const { engine } = engineWith([asking(2)], {}, { store: slowToAllow([40, 0]) });
    const { id } = await engine.createConversation(me);
    await passing(Promise.all(await allowAll(engine, id, 2)));
    expect((await engine.getConversation(id)).allowed).toHaveLength(2);
  });

  it("does not allow again what a change of the settings has forgotten", async () => {
    const { engine } = engineWith([asking(1)], {}, { store: slowToAllow([60]) });
    const { id } = await engine.createConversation(me);
    const answered = await allowAll(engine, id, 1);
    await passing(engine.idle(id));
    await passing(engine.updateConversation(id, { approval: "ask" }));
    await passing(Promise.all(answered));
    expect((await engine.getConversation(id)).allowed).toEqual([]);
  });

  it("takes the next message and new settings from whoever has just seen the end of a turn", async () => {
    const store = memoryStore();
    const slow: Store = {
      ...store,
      async setBinding(...binding) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        await store.setBinding(...binding);
      },
    };
    const { harness, log } = echo();
    const { engine } = engineWith([harness], {}, { store: slow });
    const { id } = await engine.createConversation(me);
    await engine.send(id, { ...claude, text: "one" });
    await passing(until(engine, id, "turn.ended"));
    await passing(engine.updateConversation(id, { title: "New" }));
    // Of two at once, still only one.
    const sent = await passing(
      Promise.allSettled(["two", "three"].map((text) => engine.send(id, { ...claude, text }))),
    );
    expect(sent.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
    await passing(engine.idle(id));
    expect(log.prompts).toHaveLength(2);
  });
});

it("ends the stream of a conversation that was deleted just before", async () => {
  const { engine } = engineWith([]);
  const { id } = await engine.createConversation(me);
  await engine.deleteConversation(id);
  expect(await engine.events(id).next()).toEqual({ done: true, value: undefined });
});

it("does not let a tool run when the user stops between the yes and its saving", async () => {
  const store = memoryStore();
  let save = () => {};
  let isSaving = () => {};
  const held = new Promise<void>((done) => {
    save = done;
  });
  const saving = new Promise<void>((done) => {
    isSaving = done;
  });
  const became: string[] = [];
  const { harness } = fakeHarness("claude", async (_, turn, stopped) => {
    const asked = turn.approve({ kind: "command", name: "Bash", input: { command: "rm" } });
    asked.then(
      () => became.push("ran"),
      () => became.push("did not run"),
    );
    await stopped;
    return completed;
  });
  const late: Store = {
    ...store,
    async setBinding(...binding) {
      if (binding[2]?.running) {
        isSaving();
        await held;
      }
      return store.setBinding(...binding);
    },
  };
  const { engine } = engineWith([harness], {}, { store: late });
  const { id } = await engine.createConversation(me);
  await engine.send(id, { ...claude, text: "hi" });
  const opened = (await until(engine, id, "request.opened")).at(-1);
  if (opened?.type !== "request.opened") throw new Error("Nothing was asked.");
  await engine.answer(id, opened.request.id, { type: "approval", decision: "allow" });
  await saving;
  await engine.interrupt(id);
  save();
  await engine.idle(id);
  await expect.poll(() => became).toEqual(["did not run"]);
});
