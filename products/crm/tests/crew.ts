/** Starts a CRM for a test, and gives it people. */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentIdentity, People } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import { type Pretend, pretendPeople } from "@agent-access/client/testing";
import { Database as Open } from "@miso-agent-stack/database/effect";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { serve as listen } from "@miso-agent-stack/product/effect/node";
import { atEnd, type Ending } from "@miso-agent-stack/testing";
import { type Context, Effect, Exit, Layer, Redacted, Schema, Scope } from "effect";
import { afterAll, inject } from "vitest";
import { CrmClient, CrmError } from "../src/client.ts";
import { Crm, crmLayer } from "../src/crm.ts";
import { Database } from "../src/database.ts";
import { seed } from "../src/demo.ts";
import { Directory, directoryLocal, directoryLayer } from "../src/directory.ts";
import { alone, together } from "../src/live.ts";
import { membersIn } from "../src/members.ts";
import type { Kind } from "../src/model.ts";
import { Caller, LOCAL, MemberId, OrganizationId, type Session } from "../src/session.ts";
import { type Rows, Stored } from "../src/stored.ts";
import { appAt } from "../src/web.ts";

export function temporary(t: Ending) {
  const folder = mkdtempSync(join(tmpdir(), "crm-"));
  atEnd(t, () => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
let template: Promise<Blob> | undefined;
/** What template.ts made. An empty database that starts from it is there at once. */
const empty = () =>
  (template ??= readFile(inject("template")).then((bytes) => new Blob([new Uint8Array(bytes)])));
/** A database for one test: in memory, or a new one on the server in TEST_DATABASE_URL. */
export async function database(t: Ending) {
  const { url, remove } = await testDatabase();
  const db = await Database.open(url, url === "memory:" ? { start: await empty() } : {});
  atEnd(t, async () => {
    await db.close();
    await remove();
  });
  return db;
}
/** What takes seconds to start and can be shared is made once for a file of tests. */
export function once<T>(make: (t: Ending) => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  const ends: (() => unknown)[] = [];
  afterAll(async () => {
    for (const end of ends) await end();
  });
  return () => (made ??= make({ after: (end) => ends.push(end) }));
}

const ours = once((t) => database(t));
/** The one database of a file of tests, without anything that an earlier test left in it. */
async function emptied() {
  const db = await ours();
  const tables = "members, records, history, receipts, events";
  await db.run(Effect.flatMap(Open, ({ run }) => run(`TRUNCATE ${tables}`)));
  return db;
}
/** An empty database that other processes can open: a folder, or one on the server in TEST_DATABASE_URL. */
export async function place(t: Ending) {
  const { url, remove } = await testDatabase();
  atEnd(t, remove);
  const folder = join(temporary(t), "crm");
  const server = url !== "memory:";
  return {
    folder,
    /** Whether several processes can use it at once. */
    server,
    /** The settings that name it. */
    env: (server ? { DATABASE_URL: url } : { CRM_DB: folder }) as Record<string, string>,
    /** Has it for some work, and closes it, because a folder is for one process at a time. */
    async use<T>(work: (db: Database) => Promise<T>): Promise<T> {
      const isNew = !server && !existsSync(folder);
      const db = await Database.open(server ? url : folder, isNew ? { start: await empty() } : {});
      try {
        return await work(db);
      } finally {
        await db.close();
      }
    },
  };
}
type Run = <A, E>(work: Effect.Effect<A, E>) => Promise<A>;
/** Rows in a transaction, for a test that waits for promises in between. */
const waiting = ({ all, one, run }: Rows, runPromise: Run) => ({
  all: <T extends object = Record<string, unknown>>(...statement: Parameters<Rows["run"]>) =>
    runPromise(all<T>(...statement)),
  get: <T extends object = Record<string, unknown>>(...statement: Parameters<Rows["run"]>) =>
    runPromise(one<T>(...statement)),
  run: (...statement: Parameters<Rows["run"]>) => runPromise(run(...statement)),
});
type Waiting = ReturnType<typeof waiting>;
/** What fails in `work` fails the transaction, as it is. What it runs is in the same transaction. */
const step = <T>(work: (run: Run) => Promise<T>) =>
  Effect.contextWith((context: Context.Context<never>) =>
    Effect.tryPromise({
      try: () => work(Effect.runPromiseWith(context)),
      catch: (error) => error,
    }),
  );
/** The rows of one organization, as the services read and write them. */
export const rowsOf = (db: Database, organization: string) => {
  const on =
    (way: "read" | "write") =>
    <T>(work: (rows: Waiting) => Promise<T>): Promise<T> =>
      db.run(
        Effect.flatMap(Stored, (stored) =>
          stored
            .of(OrganizationId.make(organization))
            [way]((rows) => step((run) => work(waiting(rows, run)))),
        ),
      );
  return { read: on("read"), write: on("write") };
};
const membersWaiting = (rows: Rows, runPromise: Run) => {
  const members = membersIn(rows);
  return {
    list: () => runPromise(members.list),
    get: (id: string) => runPromise(members.get(id)),
    add: async (name: string, role?: string) => {
      const { id, token } = await runPromise(members.add(name, role));
      return { id, token: Redacted.value(token) };
    },
    setRole: (id: string, role: string) => runPromise(members.setRole(id, role)),
    ofToken: (token: string) => runPromise(members.ofToken(Redacted.make(token))),
    rotate: async (id: string) => Redacted.value(await runPromise(members.rotate(id))),
    revoke: (id: string) => runPromise(members.revoke(id)),
  };
};
export type Members = ReturnType<typeof membersWaiting>;
/** Changes the members of an organization, as the commands on the server do. */
export const membersOf = <T>(
  db: Database,
  organization: string,
  work: (members: Members) => Promise<T>,
): Promise<T> =>
  db.run(
    Effect.flatMap(Stored, (stored) =>
      stored
        .of(OrganizationId.make(organization))
        .write((rows) => step((run) => work(membersWaiting(rows, run)))),
    ),
  );
const servicesHere = crmLayer.pipe(Layer.provide(directoryLocal));
/** What a member can do in one organization, without a server. */
export function crmOf(db: Database, organization: string, id: string) {
  const session: Session = {
    organization: OrganizationId.make(organization),
    ...{ member: MemberId.make(id), write: true, via: "api" },
  };
  const ask = <T, E>(work: (crm: Crm["Service"]) => Effect.Effect<T, E, Caller>) =>
    db.run(
      Effect.gen(function* () {
        const crm = yield* Crm;
        const caller = {
          session: Effect.succeed(session),
          member: crm.memberOf(session),
        };
        return yield* Effect.provideService(work(crm), Caller, caller);
      }).pipe(Effect.provide(servicesHere)),
    );
  return {
    list: <K extends Kind>(kind: K, filter: object) => ask((crm) => crm.list(kind, filter)),
    get: <K extends Kind>(kind: K, id: string) => ask((crm) => crm.get(kind, id)),
    context: <K extends Kind>(kind: K, id: string) => ask((crm) => crm.context(kind, id)),
    history: (kind: Kind, id: string) => ask((crm) => crm.history(kind, id)),
    create: <K extends Kind>(kind: K, data: unknown, key?: string) =>
      ask((crm) => crm.create(kind, data, key)),
    update: <K extends Kind>(kind: K, id: string, data: unknown, key?: string) =>
      ask((crm) => crm.update(kind, id, data, key)),
    importPeople: (data: unknown, key?: string) => ask((crm) => crm.importPeople(data, key)),
    workspace: () => ask((crm) => crm.workspace),
    followUps: (wanted: { ownerId?: string }) => ask((crm) => crm.followUps(wanted)),
  };
}
/** Fills the CRM as `--demo` does. */
export const seeded = (db: Database, id: string) =>
  db.run(Effect.provide(seed(MemberId.make(id)), servicesHere));
/** What one server knows of the people of an organization. Each call makes another server. */
export async function directoryOf(db: Database, access: People, organization: string) {
  const id = OrganizationId.make(organization);
  const layer = directoryLayer.pipe(Layer.provide(layerFrom(access)));
  const directory = await db.run(Effect.scoped(Effect.provide(Effect.service(Directory), layer)));
  return {
    readAll: () => db.run(directory.readAll(id)),
    memberOf: (person: string) => db.run(directory.memberOf(id, person)),
  };
}
/** The code of a refusal, from the services or from the client. Anything else is thrown on. */
export function codeOf(error: unknown): string {
  if (error instanceof CrmError) return error.code;
  if (error instanceof Error && "code" in error && "status" in error) return String(error.code);
  throw error;
}

/** A port that nobody has now. */
async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
/** Serves a database on a free port, as the program does. Its address is known before Agent Access is made for it. */
export async function serve(t: Ending, db: Database, peopleAt?: (origin: string) => People) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const people = peopleAt?.(origin);
  const services = people ? together(origin).pipe(Layer.provide(layerFrom(people))) : alone;
  const scope = Scope.makeUnsafe();
  atEnd(t, () => Effect.runPromise(Scope.close(scope, Exit.void)));
  await db.run(
    Effect.gen(function* () {
      const context = yield* Layer.build(services);
      yield* Effect.provideContext(listen(appAt(origin), { port }), context);
    }).pipe(Effect.provideService(Scope.Scope, scope)),
  );
  return origin;
}

/** A CRM without Agent Access, with two editors and somebody who only views. */
export async function local(t: Ending) {
  const db = await emptied();
  const [a, b, viewer] = await membersOf(
    db,
    LOCAL,
    async (members) =>
      [
        await members.add("Alex"),
        await members.add("Pat"),
        await members.add("Viewer", "viewer"),
      ] as const,
  );
  const url = await serve(t, db);
  return {
    db,
    a,
    b,
    viewer,
    url,
    api: new CrmClient(url, a.token),
  };
}

const Things = Schema.Record(Schema.String, Schema.Unknown);
const Reply = Schema.Struct({
  result: Schema.Struct({
    tools: Schema.optional(
      Schema.Array(
        Schema.StructWithRest(
          Schema.Struct({
            name: Schema.String,
            inputSchema: Schema.StructWithRest(
              Schema.Struct({ properties: Schema.optional(Things) }),
              [Things],
            ),
            annotations: Schema.Struct({ readOnlyHint: Schema.Boolean }),
            _meta: Things,
          }),
          [Things],
        ),
      ),
    ),
    resources: Schema.optional(
      Schema.Array(Schema.Struct({ uri: Schema.String, mimeType: Schema.String })),
    ),
    contents: Schema.optional(Schema.Array(Schema.Struct({ text: Schema.String }))),
    content: Schema.optional(
      Schema.Array(Schema.StructWithRest(Schema.Struct({ text: Schema.String }), [Things])),
    ),
    isError: Schema.optional(Schema.Boolean),
    structuredContent: Schema.optional(
      Schema.Struct({
        value: Schema.Any,
        lookup: Schema.optional(Schema.Unknown),
      }),
    ),
    _meta: Schema.optional(Schema.Unknown),
  }),
});
const replyOf = (body: unknown) => {
  const { result } = Schema.decodeUnknownSync(Reply)(body);
  const { tools = [], resources = [], contents = [] } = result;
  const { content = [], isError = false } = result;
  return { ...result, tools, resources, contents, content, isError };
};
export type Reply = ReturnType<typeof replyOf>;

/** A CRM with Agent Access: two organizations, and people of each. */
export async function organizations(t: Ending, given?: Database) {
  const db = given ?? (await emptied());
  let people: Pretend | undefined;
  /** Tokens that came through Kit. */
  const passes = new Map<string, { personal: boolean }>();
  const url = await serve(t, db, (origin) => {
    const pretend = pretendPeople({
      origin,
      resource: `${origin}/mcp`,
      scopes: ["read", "write"],
    });
    people = pretend;
    const { agent } = pretend;
    pretend.agent = async (request) => {
      const who = await agent(request);
      const token = request.headers.get("authorization")?.slice(7) ?? "";
      const kit = passes.get(token);
      if (who instanceof Response || !kit) return who;
      return { ...who, kit } satisfies AgentIdentity;
    };
    return pretend;
  });
  if (!people) throw Error("No people");
  const access = people;

  /** An agent that the person allowed in one organization, through HTTP and MCP. */
  const agent = (
    person: { id: string },
    organization: string | null,
    {
      scopes = ["read", "write"],
      kit,
    }: {
      scopes?: ("read" | "write")[];
      kit?: { personal: boolean };
    } = {},
  ) => {
    const token = access.allow(person.id, {
      organization,
      scopes,
      name: "Planner",
    });
    if (kit) passes.set(token, kit);
    const send = (method: string, params: object = {}, headers: Record<string, string> = {}) =>
      fetch(`${url}/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
    const rpc = async (method: string, params?: object, headers?: Record<string, string>) =>
      replyOf(await (await send(method, params, headers)).json());
    return {
      token,
      api: new CrmClient(url, token),
      send,
      rpc,
      call: (name: string, args: object, headers?: Record<string, string>) =>
        rpc("tools/call", { name, arguments: args }, headers),
    };
  };
  /** The same person in a browser. */
  const browser =
    ({ cookie }: { cookie: string }, organization?: string) =>
    (path: string, data?: object, headers: Record<string, string> = {}) =>
      fetch(url + path, {
        redirect: "manual",
        headers: {
          cookie,
          ...(organization && { "x-organization": organization }),
          ...(data && { origin: url, "content-type": "application/json" }),
          ...headers,
        },
        ...(data && { method: "POST", body: JSON.stringify(data) }),
      });
  return { db, url, access, agent, browser };
}

/** The first one, or a failed test. */
export function first<T>(items: readonly T[] | undefined): T {
  const [item] = items ?? [];
  if (item === undefined) throw Error("Expected at least one");
  return item;
}
