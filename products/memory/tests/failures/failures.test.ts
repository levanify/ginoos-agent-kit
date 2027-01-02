/** What goes wrong with every server one day. The names of the tests say what is left out, and why. */
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "@miso-agent-stack/database/effect";
import { until } from "@miso-agent-stack/testing";
import {
  type Changes,
  type Example,
  FAILURES,
  failureTests,
  type Losing,
  type Reads,
  type Thing,
  type Tried,
  type World,
} from "@miso-agent-stack/testing/failures";
import type { Who } from "@miso-agent-stack/testing/program";
import { Effect, Layer } from "effect";
import { describe, expect, test } from "vitest";
import { MIGRATIONS } from "../../src/core/schema.js";
import type { Client, EventRecord, Fact, Me } from "../../src/types.js";
import { hostedDatabase } from "../pooler.js";

/** How many steps the database of the last release has run: see `RELEASED` in tests/database.test.ts. */
const RELEASED = 4;

/** Without the pooler, because the tests stand between the server and the database themselves. */
async function database() {
  const admin = process.env.TEST_DATABASE_URL;
  if (!admin) return { url: "memory:", remove: async () => {} };
  const { direct, close } = await hostedDatabase(admin);
  return { url: direct, remove: close };
}
/** Asks the API as a program does, for a test that is about something else. */
async function ask<A>(
  { origin, callers }: World,
  route: string,
  body?: unknown,
  as: Who = callers.able,
): Promise<A> {
  const [method = "GET", path = "/"] = route.split(" ");
  const answer = await fetch(origin + path, {
    method,
    headers: { ...as, "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  expect(answer.status, `${route}\n${await answer.clone().text()}`).toBe(200);
  return answer.json() as Promise<A>;
}
/** The person whose memory it is, on a page of this server. */
const owner = ({ origin, more }: World): Who => ({ cookie: more.owner ?? "", origin });
/** Whatever was done is looked at by the person. What an agent sees is written down, and would be part of what it did. */
const factsOf = async (world: World, as = owner(world)) =>
  (await ask<{ facts: Fact[] }>(world, "GET /v1/facts?limit=500", undefined, as)).facts;
const countOf = async (world: World, text: string) =>
  (await factsOf(world)).filter((fact) => fact.text === text && fact.status === "active").length;
const aFact = async (world: World): Promise<Thing> => {
  const { fact } = await ask<{ fact: Fact }>(world, "POST /v1/facts", {
    text: `Fact ${crypto.randomUUID()}`,
  });
  return { id: fact.id };
};
const turnsOf = async (world: World, session: string, platform: string) => {
  const { events } = await ask<{ events: EventRecord[] }>(
    world,
    `GET /v1/sessions/events?platform=${platform}&session=${session}`,
    undefined,
    owner(world),
  );
  return events;
};
const turn = (session: string) => ({
  ...{ session, turn: "1", user: `About ${session}`, assistant: "Done." },
});

const open = { on: aFact, input: ({ id }: Thing) => ({ id }) } satisfies Reads;
const remember = {
  input: (_: Thing, text: string) => ({ text }),
  happened: (world: World, _: Thing, text: string) => countOf(world, text),
} satisfies Changes;
const archive = {
  ...open,
  happened: async (world: World, { id }: Thing) =>
    (await factsOf(world)).some((fact) => fact.id === id && fact.status === "active") ? 0 : 1,
  again: ["not_found"],
} satisfies Changes;

/** What an agent can do: the three tools, and the addresses at which hooks search and send each turn. */
const AGENTS = {
  recall: open,
  remember,
  search: { at: "POST /v1/recall", input: () => ({ query: "fact" }) },
  forget: archive,
  events: {
    at: "POST /v1/events",
    input: (_, session) => ({ events: [turn(session)] }),
    happened: async (world, _, session) => (await turnsOf(world, session, "codex")).length,
  },
} satisfies Record<string, Example>;

const aTurn = async (world: World): Promise<Thing> => {
  const session = `s${crypto.randomUUID().slice(0, 12)}`;
  await ask(world, "POST /v1/events", { events: [turn(session)] });
  const [event] = await turnsOf(world, session, "agent-memory");
  return { id: event?.id, platform: "agent-memory", session };
};
const aClient = async (world: World): Promise<Thing> => {
  const agent = world.callers.without["being the person"];
  const { clientId: id } = await ask<Me>(world, "GET /v1/me", undefined, agent);
  await ask(world, `PATCH /v1/clients/${id}`, { name: "Before" });
  return { id };
};
const isGone = async (world: World, { session, platform }: Thing) =>
  (await turnsOf(world, session, platform)).length ? 0 : 1;
/** What the person can do on the page. */
const PERSON = {
  connecting: { at: "GET /v1/connecting" },
  brief: { at: "GET /v1/brief" },
  item: { ...open, at: "GET /v1/items/:id" },
  facts: { at: "GET /v1/facts" },
  sessions: { at: "GET /v1/sessions" },
  turns: {
    at: "GET /v1/sessions/events",
    input: () => ({ platform: "agent-memory", session: "first" }),
  },
  clients: { at: "GET /v1/clients" },
  stats: { at: "GET /v1/stats" },
  export: { at: "GET /v1/export" },
  remember: { ...remember, at: "POST /v1/facts" },
  archive: { ...archive, at: "POST /v1/facts/:id/archive" },
  revise: {
    ...remember,
    at: "PATCH /v1/facts/:id",
    on: aFact,
    input: ({ id }, text) => ({ id, text }),
  },
  "erase a fact": {
    ...open,
    at: "DELETE /v1/facts/:id",
    happened: async (world, { id }) =>
      (await factsOf(world)).some((fact) => fact.id === id) ? 0 : 1,
    again: ["not_found"],
  },
  "erase a conversation": {
    at: "DELETE /v1/sessions?platform=:platform&session=:session",
    on: aTurn,
    input: ({ platform, session }) => ({ platform, session }),
    happened: isGone,
    again: ["not_found"],
  },
  "erase a turn": {
    at: "DELETE /v1/events/:id",
    on: aTurn,
    input: ({ id }) => ({ id }),
    happened: isGone,
    again: ["not_found"],
  },
  // What is sent says all of what it will be, and the last word counts.
  client: {
    at: "PATCH /v1/clients/:id",
    on: aClient,
    input: ({ id }) => ({ id, name: "After" }),
    async happened(world, { id }) {
      const { clients } = await ask<{ clients: Client[] }>(world, "GET /v1/clients");
      return clients.some((client) => client.id === id && client.name === "After") ? 1 : 0;
    },
  },
  import: {
    at: "POST /v1/import",
    input: (_, text) => ({ platform: "chatgpt", events: [turn(text)], facts: [{ text }] }),
    happened: async (world, _, text) =>
      Math.max((await turnsOf(world, text, "chatgpt")).length, await countOf(world, text)),
  },
  consolidate:
    "A model reads for minutes, so the server lets one worker do it and tells others to come back. The test of the queue tries it.",
} satisfies Record<string, Example>;

/** Long enough that it is read in the next round, and not when nobody has written for an hour. */
const LONG = " and so on".repeat(1800);
/** The next of those who wait, each with a memory of their own. */
let next = 0;
const waiting = new Map<string, Who>();
const queue: Tried["queue"] = {
  async put(world, what, text) {
    const cookie = world.more.waiting?.split(" ")[next++];
    const as = { cookie: cookie ?? "", origin: world.origin };
    waiting.set(text, as);
    const events = Array.from({ length: 5 }, (_, at) => ({
      ...{ ...turn(text), turn: String(at) },
      user: `${what} ${text}${at}${LONG}`,
    }));
    await ask(world, "POST /v1/events", { events }, as);
  },
  isDone: async (world, text) => (await factsOf(world, waiting.get(text))).length > 0,
};

/** Agent Access no longer knows who this is. */
const signedOut: Losing = {
  take: ({ tell }) => tell("leave"),
  restore: ({ tell }) => tell("come"),
  underWay: "Agent Access says who sent a request, and is asked once for each.",
};
const mute = async (world: World, muted: boolean) => {
  const as = owner(world);
  const { clients } = await ask<{ clients: Client[] }>(world, "GET /v1/clients", undefined, as);
  // It is there from the first time that it comes.
  const id =
    clients.find(({ name }) => name === "Kit")?.id ??
    (await ask<Me>(world, "GET /v1/me", undefined, world.callers.losing)).clientId;
  await ask(world, `PATCH /v1/clients/${id}`, { muted }, as);
};
/** Memory itself keeps who is muted, so what is under way is refused too. */
const muted: Losing = {
  give: (world) => mute(world, false),
  take: (world) => mute(world, true),
};
const both = {
  "what agents do": {
    env: { CALLERS: "agents" },
    queue: "It is the same one as with what the person does.",
    actions: AGENTS,
    leaveOut: {
      coldRead:
        "What an agent was shown is written down, so that a receipt can say later who knows what was erased.",
    },
  },
  "what the person does": {
    env: { CALLERS: "person" },
    queue,
    actions: PERSON,
    mcp: "Agents use the tools, and these addresses are for the person whose memory it is.",
  },
} satisfies Record<string, Partial<Tried>>;
// Each has a server and a database of its own, and mostly waits.
describe.for(Object.entries(both))(
  "what goes wrong one day with %s",
  { concurrent: true },
  ([, part]) => {
    const tried: Tried = {
      ...part,
      losing: signedOut,
      program: new URL("program.ts", import.meta.url),
      database,
      firstUse: {
        why: "A memory is made when its person or an agent of theirs first comes, and once a minute it is written down that an agent was here.",
        async by(world) {
          const { able, elsewhere, losing, without } = world.callers;
          for (const as of [able, elsewhere, losing, ...Object.values(without)])
            await fetch(`${world.origin}/v1/me`, { headers: as });
          await ask(world, "POST /v1/events", { events: [turn("first")] }, owner(world));
          await world.tell("seen");
        },
      },
      async programs(world) {
        const as = owner(world);
        await ask(world, "POST /v1/events", { events: [{ ...turn("stop"), user: "silent" }] }, as);
        void ask(world, "POST /v1/consolidate", {}, as).catch(() => {});
        const isAsked = join(tmpdir(), `asked-${new URL(world.origin).port}`);
        await until(() => existsSync(isAsked), { what: "the model is asked", within: 20_000 });
      },
      released: (url) =>
        Effect.runPromise(
          Effect.scoped(
            Layer.build(
              Database.layer({
                ...{ url, name: "memory", migrations: MIGRATIONS.slice(0, RELEASED) },
                versions: { table: "schema_version", lock: 727274 },
              }),
            ),
          ),
        ),
    };
    for (const { name, options, run } of failureTests(tried)) test(name, options, run);
    if (part.env.CALLERS !== "agents") return;
    const byUser: Tried = {
      ...tried,
      env: { CALLERS: "kit" },
      losing: muted,
      actions: {
        ...AGENTS,
        events: {
          ...AGENTS.events,
          keeps: "A connection of Miso Agent Stack sends no conversations.",
        },
      },
    };
    for (const { name, options, run } of failureTests(byUser))
      if (name === FAILURES.refuse) test(`${name}, when the user mutes it`, options, run);
  },
);
