/** What goes wrong with every server one day. `tried` says how this one is tried, and what is left out and why. */
import { createHash, randomUUID } from "node:crypto";
import type { Operation, OperatorApi, OperatorOperation, Scope } from "@agent-access/client";
import { migrate } from "@agent-access/core";
import { testDatabase } from "@miso-agent-stack/database/testing";
import {
  type Example,
  failureTests,
  type Thing,
  type Tried,
  type World,
} from "@miso-agent-stack/testing/failures";
import { describe, expect, test } from "vitest";
import { MIGRATIONS } from "../../../../packages/core/src/db/schema.ts";
import { openPostgres } from "../../src/postgres.ts";

/** How many steps of the schema the last release had. */
const RELEASED = 3;
const ACME = "org_acme";

/** What the operator does, for a test that is about something else. */
async function operate<Name extends OperatorOperation>(
  { origin, more: { ownerKey } }: World,
  name: Name,
  input: OperatorApi[Name]["input"],
): Promise<OperatorApi[Name]["output"]> {
  const answer = await fetch(`${origin}/v1/operator/${name}`, {
    method: "POST",
    headers: { authorization: `Bearer ${ownerKey}` },
    body: JSON.stringify(input),
  });
  expect(answer.status, `${name} of the operator`).toBe(200);
  return (await answer.json()) as OperatorApi[Name]["output"];
}
/** A page as the operator sees it, or the one that a form of theirs leads to. */
async function page({ origin, more }: World, path: string, form?: Record<string, string>) {
  const { owner = "" } = more;
  const answer = await fetch(origin + path, {
    headers: { cookie: owner, origin },
    ...(form && { method: "POST", body: new URLSearchParams(form) }),
  });
  const text = await answer.text();
  expect(answer.status, `${path}\n${text}`).toBe(200);
  return text;
}
const countOf = async (world: World, path: string, text: string) =>
  (await page(world, path)).split(text).length - 1;

/** Who runs the server, and an organization that they are in. Each makes more of what an answer could have. */
const newOrganization = async (world: World): Promise<Thing> => {
  const { id } = await operate(world, "organization", { name: "Another" });
  return { organization: id, person: world.more.person };
};
const product = (name: string) => ({
  ...{ name, url: `https://${name}.example.com/`, callback: `https://${name}.example.com/back` },
  ...{ resource: `https://${name}.example.com/mcp`, scopes: ["read", "write"] as Scope[] },
});
const newProduct = async (world: World): Promise<Thing> => {
  const given = product(`p${randomUUID().slice(0, 8)}`);
  const { id, secret } = await operate(world, "connect", given);
  return { ...given, id, secret };
};
const theProduct = async (world: World, { id }: Thing) =>
  (await operate(world, "server", {})).projects.find((one) => one.id === id);

const OPERATOR = {
  server: { input: () => ({}) },
  actions: { on: newOrganization, input: ({ organization }) => ({ organization }) },
  begin:
    "Somebody has to run the server before anything else works, and the test program sees to it.",
  organization: {
    input: (_, text) => ({ name: text, reference: text }),
    happened: async (world, _, text) =>
      (await operate(world, "server", {})).organizations.filter(({ name }) => name === text).length,
  },
  invite: {
    on: newOrganization,
    input: ({ organization }, text) => ({
      organization,
      email: `${text}@example.com`,
      role: "member",
    }),
    happened: (world, { organization }, text) =>
      countOf(world, `/organizations/${organization}/people`, `>${text}@example.com<`),
  },
  connect: {
    input: (_, text) => product(text),
    happened: async (world, _, text) =>
      (await operate(world, "server", {})).projects.filter(({ name }) => name === text).length,
    // It has the address already.
    ...{ again: ["conflict"], behind: [] },
  },
  // Here and below, what is sent says all of what it will be, and the last word counts.
  update: {
    on: newProduct,
    input: ({ id, url, callback, resource }) => ({
      ...{ id, name: "Renamed", url, callback, resource, scopes: ["read"] },
    }),
    happened: async (world, thing) =>
      (await theProduct(world, thing))?.name === "Renamed" ? 1 : 0,
  },
  secret: {
    on: newProduct,
    input: ({ id }) => ({ id }),
    async happened({ origin }, { id, secret }) {
      const authorization = `Basic ${btoa(`${id}:${secret}`)}`;
      const { status } = await fetch(`${origin}/v1/rules`, {
        ...{ method: "POST", headers: { authorization }, body: "{}" },
      });
      return status === 401 ? 1 : 0;
    },
  },
  disconnect: {
    on: newProduct,
    input: ({ id }) => ({ id }),
    happened: async (world, thing) => ((await theProduct(world, thing)) ? 0 : 1),
  },
  permit: {
    on: async (world) => ({ ...(await newOrganization(world)), ...(await newProduct(world)) }),
    input: ({ id, organization }) => ({
      ...{ project: id, principal: `organization:${organization}`, scopes: ["read"] },
    }),
    happened: async (world, { id }) => (await permitsFor(world, id)).length,
  },
  standard: {
    on: newProduct,
    input: ({ id }) => ({ project: id, scopes: ["read"], existing: true }),
    async happened(world, thing) {
      const given = (await permitsFor(world, thing.id)).filter(
        ({ principal }) => principal === `organization:${ACME}`,
      );
      return (await theProduct(world, thing))?.standard ? given.length : 0;
    },
  },
} satisfies Record<OperatorOperation, Example>;
const permitsFor = async (world: World, id: string) =>
  (await operate(world, "server", {})).permits?.filter(({ project }) => project === id) ?? [];

const uuidOf = (text: string) =>
  createHash("sha256")
    .update(text)
    .digest("hex")
    .replace(/^(.{8})(.{4})(.{3})(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5");
const KNOWN = ({ person, organization }: Thing) => ({
  principals: [`member:${organization}:${person}`, `organization:${ACME}`, `person:${person}`],
});
/** Somebody has to have credits before a product can reserve them. */
const reserved = async (world: World): Promise<Thing> => {
  const { organization, person } = await newOrganization(world);
  await page(world, "/server/organizations", {
    ...{ do: "credits", organization, credits: "10", note: "A gift" },
    reference: randomUUID(),
  });
  const reference = randomUUID();
  const { id } = await world.call("reserve", {
    ...{ organization, person, reference, what: "An image", credits: 3, minutes: 60 },
  });
  return { organization, id };
};
const PROJECTS = {
  identity: { on: newOrganization, input: ({ person }) => ({ person }) },
  agent: { input: () => ({ token: "aak_kit" }) },
  search: {
    on: newOrganization,
    input: ({ person, organization }) => ({ person, organization, text: "ol" }),
  },
  describe: { on: newOrganization, input: KNOWN },
  members: { on: newOrganization, input: KNOWN },
  rules: { on: newOrganization, input: ({ organization }) => ({ organization }) },
  reachable: { on: newOrganization, input: ({ person }) => ({ person }) },
  products: "Each call gives out another pass for a minute, so none can be given out twice.",
  pass: "Each call gives out another pass for ten minutes, so none can be given out twice.",
  invite: {
    on: newOrganization,
    input: ({ person, organization }, text) => ({
      ...{ person, organization, email: `${text}@example.com` },
      ...{ about: "A board", returnTo: "https://kit.example.com/boards/1" },
    }),
    happened: (world, { organization }, text) =>
      countOf(world, `/organizations/${organization}/people`, `>${text}@example.com<`),
  },
  record: {
    on: newOrganization,
    input: ({ person, organization }, text) => ({
      actions: [
        {
          ...{ id: uuidOf(text), at: "2026-05-04T09:00:00.000Z", organization, person },
          ...{ connection: "con_kit", trace: null, action: text, outcome: "ok", item: null, ms: 5 },
        },
      ],
    }),
    happened: (world, { organization }, text) =>
      countOf(world, `/organizations/${organization}/actions`, `<small>${text}<`),
  },
  reserve: {
    input: (_, text) => ({
      ...{ organization: ACME, person: null, reference: text, what: text },
      ...{ credits: 1, minutes: 60 },
    }),
    happened: (world, _, text) => countOf(world, `/organizations/${ACME}/usage`, `>${text}<`),
  },
  settle: {
    on: reserved,
    input: ({ id }) => ({ id, credits: 1 }),
    async happened(world, { organization }) {
      const usage = await page(world, `/organizations/${organization}/usage`);
      return 10 - Number(/([\d.]+) are left/.exec(usage)?.[1]);
    },
  },
} satisfies Record<Operation, Example>;

const at = (path: string, examples: Readonly<Record<string, Example>>): Tried["actions"] =>
  Object.fromEntries(
    Object.entries(examples).map(([name, example]) => [
      name,
      typeof example === "string" ? example : { ...example, at: `POST ${path}${name}` },
    ]),
  );
/** Each has callers of its own, who cannot do anything with the other one. */
const both = {
  "the API for projects": {
    env: { CALLERS: "projects" },
    actions: at("/v1/", PROJECTS),
    losing: "Not run yet: how this is tested is not decided.",
    leaveOut: { refuse: "Not run yet: how this is tested is not decided." },
  },
  "the API for the operator": {
    env: { CALLERS: "operator" },
    actions: at("/v1/operator/", OPERATOR),
    losing: "The owner key stands in the settings, and another one needs a new start.",
    leaveOut: {
      stop: "It is the same server, and the API for projects tries it.",
      manyServers: "It is the same server, and the API for projects tries it.",
    },
  },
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
      mcp: "Agents use the products, and products ask Agent Access. The forms of the portal have tests of their own.",
      programs: "Agent Access starts no other programs.",
      queue: "Agent Access does everything while somebody waits for it.",
      async released(url) {
        const db = openPostgres(url, 1);
        await migrate(db, MIGRATIONS.slice(0, RELEASED));
        await db.close();
      },
    });
    for (const { name, options, run } of tests) test(name, options, run);
  },
);
