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
import { Effect, Layer } from "effect";
import pg from "pg";
import { describe, expect, test } from "vitest";
import { MIGRATIONS } from "../../src/schema.js";
import type { Brain, Look, Rule } from "../../src/types.js";
import { hostedDatabase } from "../pooler.js";

/** How many steps the database of the last release has run: see those in tests/architecture.test.ts. */
const RELEASED = 14;

/** Without the pooler, because the tests stand between the server and the database themselves. */
async function database() {
  const admin = process.env.TEST_DATABASE_URL;
  if (!admin) return { url: "memory:", remove: async () => {} };
  const { direct, close } = await hostedDatabase(admin);
  return { url: direct, remove: close };
}
/** Asks the API as Alice does on her page. She owns every brain here. */
async function ask<A>({ origin, more }: World, route: string, body?: unknown): Promise<A> {
  const [method = "GET", path = "/"] = route.split(" ");
  const answer = await fetch(origin + path, {
    method,
    headers: { cookie: more.owner ?? "", origin, "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  expect(answer.status, `${route}\n${await answer.clone().text()}`).toBe(200);
  return answer.json() as Promise<A>;
}
type Row = readonly [sql: string, ...values: unknown[]];
/** Puts in what only a model or a filter would bring, all of it at once: a name that nothing speaks of is tidied away. */
async function put({ more }: World, ...rows: readonly Row[]) {
  const client = new pg.Client({ connectionString: more.database });
  await client.connect();
  try {
    await client.query("begin");
    for (const [sql, ...values] of rows) await client.query(sql, values);
    await client.query("commit");
  } finally {
    await client.end();
  }
}
const digits = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);

async function aBrain(world: World, options: object = {}): Promise<Thing> {
  const { brain } = await ask<{ brain: Brain }>(world, "POST /v1/brains", {
    ...{ name: `Brain ${digits()}`, ...options },
  });
  const { editor, viewer } = world.more;
  for (const [principal, role] of [
    [editor, "editor"],
    [viewer, "viewer"],
  ])
    await ask(world, `POST /v1/brains/${brain.id}/sharing`, { principal, role });
  return { brain: brain.id };
}
/** One that the others stand in, so that there is more in it each time. */
const shelves = new Map<string, Promise<Thing>>();
const shelf = ({ more, ...world }: World): Promise<Thing> => {
  const key = new URL(more.database ?? "").pathname;
  const kept = shelves.get(key) ?? aBrain({ more, ...world }, { name: "Shelf" });
  shelves.set(key, kept);
  return kept;
};
const at = ({ brain }: Thing, path = "") => `/v1/brains/${brain}${path}`;

const aNote = (key: string) => ({ key, title: key, text: `${key} sells cranes.`, kind: "note" });
const aSource = async (world: World): Promise<Thing> => {
  const { brain } = await shelf(world);
  const key = `note${digits()}`;
  const { id } = await ask<{ id: string }>(world, `POST ${at({ brain })}/feed`, aNote(key));
  return { brain, id, key };
};
const anEntity = (brain: string, mergedInto: string | null = null) => {
  const id = `e_${digits()}`;
  const rows: Row[] = [
    [
      "insert into entities (brain_id, id, type, name, merged_into) values ($1, $2, 'organisation', $2, $3)",
      ...[brain, id, mergedInto],
    ],
    ["insert into names (brain_id, entity_id, key, name) values ($1, $2, $2, $2)", brain, id],
  ];
  return { id, rows };
};
/** What a model would have read in a source. */
const aClaim = async (world: World): Promise<Thing> => {
  const { brain, id: source, key } = await aSource(world);
  const id = `c_${digits()}`;
  const entity = anEntity(brain);
  await put(
    world,
    ...entity.rows,
    [
      `insert into claims (brain_id, id, subject, relation, text, trust, terms, length)
         values ($1, $2, $3, 'measured', $4, 1, '', 1)`,
      ...[brain, id, entity.id, `${key} sells cranes.`],
    ],
    [
      "insert into claim_entities (brain_id, claim_id, entity_id, place) values ($1, $2, $3, 0)",
      ...[brain, id, entity.id],
    ],
    [
      "insert into evidence (brain_id, claim_id, source_id, quote) values ($1, $2, $3, $4)",
      ...[brain, id, source, `${key} sells cranes.`],
    ],
  );
  return { brain, id, key, entity: entity.id };
};
const look = (world: World, thing: Thing, show: string, words: string) =>
  ask<Look>(world, `GET ${at(thing)}/look?show=${show}&words=${words}`);
const isThere = async (world: World, route: string, thing: Thing, list: string) =>
  (await ask<Record<string, { id: string }[]>>(world, `GET ${at(thing)}${route}`))[list]?.some(
    ({ id }) => id === thing.id,
  )
    ? 1
    : 0;
const isGone = async (...which: Parameters<typeof isThere>) => 1 - (await isThere(...which));

const feed = {
  on: shelf,
  input: ({ brain }, text) => ({ brain, ...aNote(text) }),
  happened: async (world, thing, text) => (await look(world, thing, "all", text)).total,
} satisfies Changes;
const correct = {
  on: aClaim,
  input: ({ brain, id }: Thing, text: string) => ({ brain, id, text }),
  happened: async (world: World, thing: Thing, text: string) =>
    (await look(world, thing, "facts", text)).total,
  again: ["conflict"],
} satisfies Changes;

const aRule = async (world: World): Promise<Thing> => {
  const thing = await shelf(world);
  const rule = { name: "Cranes", instructions: "Bring mail about cranes." };
  return { ...thing, ...(await ask<{ id: string }>(world, `POST ${at(thing)}/rules`, rule)) };
};
const inShelf = { on: shelf } satisfies Reads;
/** The seven tools. */
const AGENTS = {
  search: { on: aSource, input: ({ brain, key }) => ({ brain, query: key }) },
  entities: inShelf,
  open: { on: aSource, input: ({ brain, id }) => ({ brain, id }) },
  related: { on: aClaim, input: ({ brain, entity }) => ({ brain, from: entity }) },
  feed: { ...feed, input: ({ brain }, text) => ({ brain, items: [aNote(text)] }) },
  // It reads too, and an agent says with it that it has done what a rule asks for.
  feeding_plan: {
    on: aRule,
    input: ({ brain, id }) => ({ brain, done: id }),
    async happened(world, thing) {
      const { rules } = await ask<{ rules: Rule[] }>(world, `GET ${at(thing)}/rules`);
      return rules.some(({ id, lastRunAt }) => id === thing.id && lastRunAt) ? 1 : 0;
    },
    keeps: "Only whoever made a rule can say that it was done, and here that is not `losing`.",
  },
  correct: {
    ...correct,
    input: ({ brain, id }, text) => ({ brain, claim: id, text }),
    // Over MCP a refusal has words and no code, and this is the status of the answer.
    again: ["200"],
  },
} satisfies Record<string, Example>;

const B = "/v1/brains/:brain";
const sharedWith = async (world: World, thing: Thing) => {
  const { shares } = await ask<{ shares: { principal: string }[] }>(
    world,
    `GET ${at(thing)}/sharing`,
  );
  return shares.some(({ principal }) => principal === world.more.nobody) ? 1 : 0;
};
const aGap = async (world: World): Promise<Thing> => {
  const thing: Thing = { ...(await shelf(world)), id: `q_${digits()}` };
  const gap = "insert into gaps (brain_id, id, key, question) values ($1, $2, $2, $2)";
  await put(world, [gap, thing.brain, thing.id]);
  return thing;
};
const aQuestion = async (world: World): Promise<Thing> => {
  const { brain } = await shelf(world);
  const [a, b] = [anEntity(brain), anEntity(brain)];
  const id = `m_${digits()}`;
  const merge = "insert into merges (brain_id, id, a, b, reason) values ($1, $2, $3, $4, 'alike')";
  await put(world, ...a.rows, ...b.rows, [merge, brain, id, a.id, b.id]);
  return { brain, id };
};
const aMerged = async (world: World): Promise<Thing> => {
  const { brain } = await shelf(world);
  const into = anEntity(brain);
  const { id, rows } = anEntity(brain, into.id);
  await put(world, ...into.rows, ...rows);
  return { brain, id, into: into.id };
};
const aLeftOut = async (world: World): Promise<Thing> => {
  const { brain } = await shelf(world);
  const key = `left${digits()}`;
  const leftOut =
    "insert into left_out (brain_id, key, title, reason) values ($1, $2, $2, 'a filter')";
  await put(world, [leftOut, brain, key]);
  return { brain, key };
};
const overview = (world: World, thing: Thing) =>
  ask<{ brain: Brain; on: { facts: boolean } }>(world, `GET ${at(thing)}/overview`);
const which = ({ brain, id }: Thing) => ({ brain, id });
const SPAM = [{ do: "leave_out", from: ["spam.example"] }];
const EVERYBODY = "Everybody who is signed in may ask it, and gets what is theirs.";
/** What somebody can do on the page with a brain, with the role that they have in it. */
const BRAINS = {
  me: { at: "GET /v1/me", keeps: EVERYBODY },
  brains: { at: "GET /v1/brains", keeps: EVERYBODY },
  connecting: { at: "GET /v1/connecting", keeps: EVERYBODY },
  "make a brain":
    "Nothing that is sent says which brain it is, so the same request again makes another one, and its owner sees both.",
  "change a brain": {
    at: `PATCH ${B}`,
    on: aBrain,
    input: ({ brain }) => ({ brain, name: "After" }),
    happened: async (world, thing) =>
      (await overview(world, thing)).brain.name === "After" ? 1 : 0,
  },
  "delete a brain": {
    at: `DELETE ${B}`,
    on: aBrain,
    input: ({ brain }) => ({ brain }),
    async happened(world, { brain }) {
      const { brains } = await ask<{ brains: Brain[] }>(world, "GET /v1/brains");
      return brains.some(({ id }) => id === brain) ? 0 : 1;
    },
    again: ["not_found"],
  },
  sharing: { ...inShelf, at: `GET ${B}/sharing` },
  share: {
    at: `POST ${B}/sharing`,
    on: async (world) => ({ ...(await aBrain(world)), principal: world.more.nobody }),
    input: ({ brain, principal }) => ({ brain, principal, role: "viewer" }),
    happened: sharedWith,
  },
  unshare: {
    at: `DELETE ${B}/sharing`,
    async on(world) {
      const thing = await aBrain(world);
      const { nobody: principal } = world.more;
      await ask(world, `POST ${at(thing)}/sharing`, { principal, role: "viewer" });
      return { ...thing, principal };
    },
    input: ({ brain, principal }) => ({ brain, principal }),
    happened: async (world, thing) => 1 - (await sharedWith(world, thing)),
  },
  overview: { ...inShelf, at: `GET ${B}/overview` },
  switch: {
    at: `POST ${B}/switches`,
    on: (world) => aBrain(world, { facts: true }),
    input: ({ brain }) => ({ brain, facts: false }),
    happened: async (world, thing) => ((await overview(world, thing)).on.facts ? 0 : 1),
  },
  terms: { ...inShelf, at: `GET ${B}/terms` },
  "add a term": {
    at: `POST ${B}/terms`,
    on: aBrain,
    input: ({ brain }, text) => ({ brain, of: "topic", name: text, about: "Cranes" }),
    async happened(world, thing, text) {
      const { terms } = await ask<{ terms: { name: string }[] }>(world, `GET ${at(thing)}/terms`);
      return terms.filter(({ name }) => name === text).length;
    },
  },
  policies: { ...inShelf, at: `GET ${B}/policies` },
  "set a policy": {
    at: `PUT ${B}/policies/:whose`,
    on: aBrain,
    input: ({ brain }) => ({ brain, whose: "brain", filters: SPAM }),
    async happened(world, thing) {
      const { brain } = await ask<{ brain: { filters: unknown[] } }>(
        world,
        `GET ${at(thing)}/policies`,
      );
      return brain.filters.length;
    },
  },
  rules: { ...inShelf, at: `GET ${B}/rules` },
  "add a rule":
    "Nothing that is sent says which rule it is, so the same request again makes another one, and its owner sees both.",
  "remove a rule": {
    at: `DELETE ${B}/rules/:id`,
    on: aRule,
    input: which,
    happened: (world, thing) => isGone(world, "/rules", thing, "rules"),
    again: ["not_found"],
  },
  relabel:
    "It only says that labels are to be made again, and nobody sees that before a model has made them.",
  tend: "A model reads for minutes, so the server lets one worker do it. The tests of the queue and of stopping try it.",
} satisfies Record<string, Example>;
/** And with what is in it. */
const CONTENTS = {
  search: {
    at: `POST ${B}/search`,
    on: aSource,
    input: ({ brain, key }) => ({ brain, query: key }),
  },
  every: { at: `POST ${B}/every`, on: aSource, input: ({ brain, key }) => ({ brain, query: key }) },
  "open many": {
    at: `POST ${B}/open`,
    on: aSource,
    input: ({ brain, id }) => ({ brain, ids: [id] }),
  },
  open: { at: `GET ${B}/open/:id`, on: aSource, input: which },
  related: {
    at: `GET ${B}/related`,
    on: aClaim,
    input: ({ brain, entity }) => ({ brain, from: entity }),
  },
  entities: { ...inShelf, at: `GET ${B}/entities` },
  graph: { ...inShelf, at: `GET ${B}/graph` },
  sources: { ...inShelf, at: `GET ${B}/sources` },
  skills: { ...inShelf, at: `GET ${B}/skills` },
  gaps: { ...inShelf, at: `GET ${B}/gaps` },
  "close a gap": {
    at: `DELETE ${B}/gaps/:id`,
    on: aGap,
    input: which,
    happened: (world, thing) => isGone(world, "/gaps", thing, "gaps"),
  },
  feed: { ...feed, at: `POST ${B}/feed` },
  "feed a file": {
    ...feed,
    at: `POST ${B}/files?name=:name`,
    input: ({ brain }, text) => ({ brain, name: `${text}.txt`, text }),
  },
  file: {
    at: `GET ${B}/sources/:id/file`,
    async on(world) {
      const { brain } = await shelf(world);
      const route = `POST ${at({ brain })}/files?name=note${digits()}.txt`;
      return { brain, ...(await ask<{ id: string }>(world, route, { text: digits() })) };
    },
    input: which,
  },
  linked: { at: `GET ${B}/sources/:id/linked`, on: aSource, input: which },
  erase: {
    at: `DELETE ${B}/sources/:id`,
    on: aSource,
    input: which,
    happened: async (world, thing) => 1 - (await look(world, thing, "all", thing.key)).total,
    again: ["not_found"],
  },
  "remove a claim": {
    at: `DELETE ${B}/claims/:id`,
    on: aClaim,
    input: which,
    happened: async (world, thing) => 1 - (await look(world, thing, "facts", thing.key)).total,
    again: ["not_found"],
  },
  correct: { ...correct, at: `POST ${B}/claims/:id/correct` },
  look: { ...inShelf, at: `GET ${B}/look` },
  allow: {
    at: `POST ${B}/allow`,
    on: aLeftOut,
    input: ({ brain, key }) => ({ brain, key }),
    async happened(world, thing) {
      const { leftOut } = await look(world, thing, "left_out", thing.key);
      return leftOut.filter(({ allowed }) => allowed).length;
    },
  },
  review:
    "Only an owner may read it, and the test of rights expects that what an owner may do changes something. Decide reads it.",
  decide: {
    at: `POST ${B}/review`,
    on: aQuestion,
    input: ({ brain, id }) => ({ brain, id, approve: true }),
    happened: (world, thing) => isGone(world, "/review", thing, "items"),
    again: ["conflict"],
  },
  merged: {
    at: `GET ${B}/entities/:id/merged`,
    on: aMerged,
    input: ({ brain, into }) => ({ brain, id: into }),
  },
  separate: {
    at: `POST ${B}/entities/:id/separate`,
    on: aMerged,
    input: which,
    async happened(world, { brain, id, into }) {
      const route = `GET ${at({ brain })}/entities/${into}/merged`;
      const { merged } = await ask<{ merged: { id: string }[] }>(world, route);
      return merged.some((each) => each.id === id) ? 0 : 1;
    },
    again: ["not_found"],
  },
  export: { ...inShelf, at: `GET ${B}/export` },
} satisfies Record<string, Example>;

/** Who feeds a brain gets its facts when upkeep has read it. Each brain here belongs to another team. */
const fed = new Map<string, Thing>();
const queue: Tried["queue"] = {
  async put(world, what, text) {
    const thing = await aBrain(world, { facts: true });
    const words = what === "good" ? text : `${what}${text}`;
    fed.set(text, thing);
    await ask(world, `POST ${at(thing)}/feed`, aNote(words));
    // Upkeep waits for a pause in what comes in.
    const aged = "update sources set fed_at = fed_at - interval '1 hour' where brain_id = $1";
    await put(world, [aged, thing.brain]);
  },
  isDone: async (world, text) =>
    (await look(world, fed.get(text) ?? {}, "facts", text)).claims.length > 0,
};

/** Brain itself keeps whom a brain is shared with, so a change that is under way is refused too. */
const unshared = (role: string) =>
  ({
    give: (world, thing) =>
      ask(world, `POST ${at(thing)}/sharing`, { principal: world.more.losing, role }),
    take: (world, thing) =>
      ask(world, `DELETE ${at(thing)}/sharing`, { principal: world.more.losing }),
  }) satisfies Losing;
/** They leave the organization, and the brain stays shared with who they were there. */
const left = (role: string): Losing => ({
  ...{ give: unshared(role).give, take: ({ tell }) => tell("leave") },
  restore: ({ tell }) => tell("come"),
  underWay:
    "Agent Access says who somebody is and where they belong, and is asked once per request.",
});
const ON_PAGE = "Agents use the tools, and these addresses are for people on the page.";
const all = {
  "what agents do": {
    role: "editor",
    env: { CALLERS: "agents" },
    queue: "It is the same one as with what people do with a brain.",
    actions: AGENTS,
  },
  "what people do with a brain": {
    role: "owner",
    env: { CALLERS: "people" },
    queue,
    actions: BRAINS,
    mcp: ON_PAGE,
  },
  "what people do with what is in it": {
    role: "owner",
    env: { CALLERS: "people" },
    queue: "It is the same one as with what people do with a brain.",
    actions: CONTENTS,
    mcp: ON_PAGE,
  },
} satisfies Record<string, Partial<Tried> & { role: string }>;
// Each has a server and a database of its own, and mostly waits.
describe.for(Object.entries(all))(
  "what goes wrong one day with %s",
  { concurrent: true },
  ([, { role, ...part }]) => {
    const tried: Tried = {
      ...part,
      program: new URL("program.ts", import.meta.url),
      database,
      losing: unshared(role),
      async programs(world) {
        const thing = await aBrain(world, { facts: true });
        await ask(world, `POST ${at(thing)}/feed`, aNote("silent"));
        void ask(world, `POST ${at(thing)}/tend`, {}).catch(() => {});
        const isAsked = join(tmpdir(), `asked-${new URL(world.origin).port}`);
        await until(() => existsSync(isAsked), { what: "the model is asked", within: 20_000 });
      },
      released: (url) =>
        Effect.runPromise(
          Effect.scoped(
            Layer.build(
              Database.layer({
                ...{ url, name: "brain", migrations: MIGRATIONS.slice(0, RELEASED) },
                versions: { table: "brain_schema_version", lock: 727275 },
              }),
            ),
          ),
        ),
    };
    for (const { name, options, run } of failureTests(tried)) test(name, options, run);
    for (const { name, options, run } of failureTests({ ...tried, losing: left(role) }))
      if (name === FAILURES.refuse) test(`${name}, in Agent Access`, options, run);
  },
);
