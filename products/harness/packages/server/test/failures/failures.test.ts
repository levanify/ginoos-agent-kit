/** What goes wrong with every server one day. `tried` says how this one is tried, and what is left out and why. */
import { createHash } from "node:crypto";
import type { LogEvent } from "@levanify/harness-core/effect";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { until } from "@miso-agent-stack/testing";
import {
  type Example,
  failureTests,
  type Thing,
  type Tried,
  type World,
} from "@miso-agent-stack/testing/failures";
import pg from "pg";
import { describe, test } from "vitest";
import { openDatabase } from "../../src/index.ts";
import type { Endpoint } from "../../src/names.ts";

const MODEL = "claude-opus-5-6";
const PLANS = "Plans";
const uuidOf = (text: string) =>
  createHash("sha256")
    .update(text)
    .digest("hex")
    .replace(/^(.{8})(.{4})(.{3})(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5");

async function rowsOf<Row extends pg.QueryResultRow>({ more }: World, sql: string, id: string) {
  const db = new pg.Client({ connectionString: more.database });
  await db.connect();
  try {
    return (await db.query<Row>(sql, [id])).rows;
  } finally {
    await db.end();
  }
}
/** What is in the log of a conversation. The stream of it has no end, so it cannot say what is not there. */
const logOf = async (world: World, conversation: string): Promise<LogEvent[]> =>
  (
    await rowsOf<{ turn_id: string; data: string }>(
      ...([
        world,
        "SELECT turn_id, data FROM events WHERE conversation_id = $1 ORDER BY seq",
      ] as const),
      conversation,
    )
  ).map(({ turn_id, data }) => ({ ...JSON.parse(data), turnId: turn_id }));
const countIn = async (world: World, { id }: Thing, is: (event: LogEvent) => boolean) =>
  (await logOf(world, id)).filter(is).length;

const START = "POST /v1/conversations";
const SEND = "POST /v1/conversations/:id/messages";
/** As `able`, past the lists: each of them knows only its own actions. */
async function call({ origin, callers }: World, method: string, path: string, body?: object) {
  const headers = { "content-type": "application/json", ...callers.able };
  const answer = await fetch(`${origin}/v1${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  if (!answer.ok && answer.status !== 404)
    throw new Error(`${method} ${path} got ${answer.status} ${await answer.text()}`);
  return answer;
}
const newConversation = async (world: World): Promise<Thing> => {
  const made = await call(world, "POST", "/conversations", { title: PLANS, connections: [] });
  return { id: (await made.json()).id };
};
const send = (world: World, { id }: Thing, message: object) =>
  call(world, "POST", `/conversations/${id}/messages`, { model: MODEL, ...message });
/** A conversation whose turn waits for an answer. */
const asking = async (world: World): Promise<Thing> => {
  const { id } = await newConversation(world);
  await send(world, { id }, { text: "ask first" });
  const request = await until(
    async () => {
      const opened = (await logOf(world, id)).find(({ type }) => type === "request.opened");
      return opened?.type === "request.opened" && opened.request.id;
    },
    { what: "the turn asks" },
  );
  return { id, request };
};
const RED =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const withImage = async (world: World): Promise<Thing> => {
  const { id } = await newConversation(world);
  const images = [{ mediaType: "image/png", data: RED }];
  await send(world, { id }, { text: "look", images });
  // The last thing that a turn saves, so that nothing of it is taken for what comes now.
  const seen = "SELECT 1 FROM bindings WHERE conversation_id = $1";
  await until(async () => (await rowsOf(world, seen, id)).length > 0, { what: "the turn is over" });
  const [said] = (await logOf(world, id)).flatMap((event) =>
    event.type === "item.completed" && event.item.type === "message" ? [event.item] : [],
  );
  return { id, image: said?.images?.[0]?.id };
};

/** What an agent of a person can do. */
const AGENTS = {
  "GET /v1/me": {},
  "GET /v1/models": {},
  "GET /v1/conversations": {},
  [START]: {
    input: (_, text) => ({ id: uuidOf(text), title: text, connections: [] }),
    happened: async ({ call }, _, text) => {
      const { conversations } = await call("GET /v1/conversations", {});
      return conversations.filter(({ title }: { title: string }) => title === text).length;
    },
  },
  "GET /v1/conversations/:id": { on: newConversation },
  "PATCH /v1/conversations/:id": {
    on: newConversation,
    // What is sent says all of what it will be, and the last word counts.
    input: ({ id }, text) => ({ id, title: text }),
    happened: async ({ call }, { id }) => {
      const { title } = await call("GET /v1/conversations/:id", { id });
      return title === PLANS ? 0 : 1;
    },
  },
  [SEND]: {
    on: newConversation,
    input: ({ id }, text) => ({ conversation: id, id: uuidOf(text), model: MODEL, text }),
    happened: (world, thing, text) =>
      countIn(
        ...([world, thing] as const),
        (event) =>
          event.type === "item.completed" &&
          event.item.type === "message" &&
          event.item.text === text,
      ),
    // The turn of another message runs.
    behind: ["conflict"],
  },
  "GET /v1/conversations/:id/images/:image": { on: withImage },
  "POST /v1/conversations/:id/interrupt": {
    on: asking,
    input: ({ id }) => ({ id }),
    happened: (world, thing) => countIn(world, thing, ({ type }) => type === "turn.ended"),
  },
  "POST /v1/conversations/:id/requests/:request": {
    on: asking,
    input: ({ id, request }) => ({ id, request, type: "approval", decision: "allow" }),
    // When the server stops before it has the answer, it says no itself.
    happened: (world, thing) => countIn(world, thing, ({ type }) => type === "request.resolved"),
    again: ["conflict"],
  },
  "GET /v1/conversations/:id/events":
    "It goes on for as long as somebody follows it, and has tests of its own.",
} satisfies Partial<Record<Endpoint, Example>>;

const HINT = "1234";
const ANTHROPIC = { type: "anthropic" };
const OWN = "It is about what whoever asks has themselves, and nothing in it is an ID.";
const keysOf = async (world: World) => {
  const { keys } = await (await call(world, "GET", "/keys")).json();
  return keys.filter(({ hint }: { hint: string }) => hint === HINT).length;
};
const connectionsOf = async (world: World, name: string) => {
  const { connections } = await (await call(world, "GET", "/connections")).json();
  return connections.filter((one: { name: string }) => one.name === name).length;
};
const officeAt = (text: string) => ({ url: `https://${text}.example/mcp` });
/** What only a person can do who is there themselves. */
const PEOPLE = {
  "GET /v1/products": {},
  "GET /v1/keys": {},
  // There is one of each type, and the last word counts.
  "PUT /v1/keys": {
    on: async (world) => {
      await call(world, "DELETE", `/keys/${ANTHROPIC.type}`);
      return ANTHROPIC;
    },
    input: ({ type }, text) => ({ type, apiKey: `sk-${text}-${HINT}` }),
    happened: keysOf,
    apart: OWN,
  },
  "DELETE /v1/keys/:type": {
    on: async (world) => {
      await call(world, "PUT", "/keys", { ...ANTHROPIC, apiKey: `sk-of-ada-${HINT}` });
      return ANTHROPIC;
    },
    input: ({ type }) => ({ type }),
    happened: async (world) => 1 - (await keysOf(world)),
    apart: OWN,
  },
  "GET /v1/connections": {},
  "PUT /v1/connections/:name": {
    input: (_, text) => ({ name: text, ...officeAt(text) }),
    happened: (world, _, text) => connectionsOf(world, text),
  },
  "DELETE /v1/connections/:name": {
    on: async (world) => {
      const name = `office-${crypto.randomUUID().slice(0, 8)}`;
      await call(world, "PUT", `/connections/${name}`, officeAt("office"));
      return { name };
    },
    input: ({ name }) => ({ name }),
    happened: async (world, { name }) => 1 - (await connectionsOf(world, name)),
    apart: OWN,
  },
  "DELETE /v1/conversations/:id": {
    on: newConversation,
    input: ({ id }) => ({ id }),
    happened: async (world, { id }) =>
      (await call(world, "GET", `/conversations/${id}`)).ok ? 0 : 1,
    again: ["not_found"],
  },
} satisfies Partial<Record<Endpoint, Example>>;
({ ...AGENTS, ...PEOPLE }) satisfies Record<Endpoint, Example>;

const at = (examples: Readonly<Record<string, Example>>): Tried["actions"] =>
  Object.fromEntries(
    Object.entries(examples).map(([name, example]) => [
      name,
      // A message has an `id` of its own.
      typeof example === "string"
        ? example
        : { ...example, at: name.replace(":id/messages", ":conversation/messages") },
    ]),
  );
const both = {
  "what an agent can do": { env: { CALLERS: "agents" }, actions: at(AGENTS) },
  "what a person can do": { env: { CALLERS: "people" }, actions: at(PEOPLE) },
} satisfies Record<string, Partial<Tried>>;

// Each has a server and a database of its own, and mostly waits.
describe.for(Object.entries(both))(
  "what goes wrong one day with %s",
  { concurrent: true },
  ([, part]) => {
    const tests = failureTests({
      ...part,
      program: new URL("program.ts", import.meta.url),
      database: testDatabase,
      mcp: "Agent Harness uses the tools of others, and offers none.",
      losing: "Not run yet: how this is tested is not decided.",
      programs: async (world) => {
        const { id } = await newConversation(world);
        await send(world, { id }, { text: "stubborn" });
        const runs = ({ type }: LogEvent) => type === "item.completed";
        // The message, and the harness once it has started the program.
        await until(async () => (await countIn(world, { id }, runs)) === 2, { what: "it runs" });
      },
      queue: "Turns run in the server that took the message, and a stopped one is not run again.",
      released: async (url) => (await openDatabase({ url })).close(),
    });
    for (const { name, options, run } of tests) test(name, options, run);
  },
);
