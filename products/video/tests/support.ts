import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pretendPeople } from "@agent-access/client/testing";
import { openDatabase } from "@agent-kit/database";
import { testDatabase } from "@agent-kit/database/testing";
import { z } from "zod";
import type { Action } from "../src/action.ts";
import { createClient } from "../src/client.ts";
import { MIGRATIONS } from "../src/schema.ts";
import { createVideo, peopleOf } from "../src/server.ts";
import { type Actor, createStore } from "../src/store.ts";
import type { Renderer } from "../src/worker.ts";

export const origin = "http://localhost:4800";
export const options = peopleOf(origin);
export const bearer = (token: string) => ({ authorization: "Bearer " + token });

/** Set by the checks that run at night, which try many more cases. */
export const NIGHT = process.env.NIGHT === "1";

/** The value, or a failed test that says what was missing. */
export function must<T>(value: T, what = "a value"): NonNullable<T> {
  if (value === undefined || value === null) throw Error("Expected " + what);
  return value;
}

type Test = { after(end: () => unknown): void };
const ends = new WeakMap<Test, (() => unknown)[]>();
/** Like `t.after`, and what began last ends first: a server before its database, and that before its folder. */
export function atEnd(t: Test, end: () => unknown) {
  const list = ends.get(t) ?? [];
  if (!list.length) {
    ends.set(t, list);
    t.after(async () => {
      for (const end of list.reverse()) await end();
    });
  }
  list.push(end);
}

/** An empty database: built in, or a new one on the server in TEST_DATABASE_URL. */
export async function database(t: Test) {
  const { url, remove } = await testDatabase();
  atEnd(t, remove);
  return url;
}
/** One that is still there when it is opened again. */
export async function lasting(t: Test) {
  const url = await database(t);
  return url === "memory:" ? join(folder(t), "video") : url;
}

/**
 * The rows about projects and their renders, which a test can take out and put back, and new stores over them. A store
 * remembers nothing, so a new one is what a restart gives.
 */
export async function rows(t: Test) {
  const db = await openDatabase({ url: await database(t), name: "video", migrations: MIGRATIONS });
  atEnd(t, () => db.close());
  const tables = ["projects", "shares", "versions", "jobs", "files"];
  return {
    db,
    store: () => createStore(db),
    async take() {
      const each = tables.map((table) => `'${table}',(SELECT json_agg(t) FROM ${table} t)`);
      const row = await db.one(`SELECT json_build_object(${each})::text AS taken`);
      return z.record(z.string(), z.unknown()).parse(JSON.parse(String(row?.taken)));
    },
    /** Two statements, as it is done thousands of times. References are checked at the end of each. */
    async putBack(taken: Record<string, unknown>) {
      const all = (each: (table: string, i: number) => string) =>
        `WITH ${tables.map((table, i) => `new_${table} AS (${each(table, i)})`)} SELECT`;
      await db.all(all((table) => `DELETE FROM ${table}`));
      await db.all(
        all(
          (table, i) =>
            `INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table},$${i + 1})`,
        ),
        tables.map((table) => JSON.stringify(taken[table] ?? [])),
      );
    },
  };
}

/** Two organizations. Alice is in both and Bob is in Studio. */
export function invite() {
  const people = pretendPeople(options);
  const org = people.organization("Studio");
  const other = people.organization("Other");
  return { people, org, other, alice: people.person("Alice", org, other), bob: people.person("Bob", org) };
}
type Setup = { render: Renderer; url: string; cast: ReturnType<typeof invite> };

/** A server for these people. `key` is an agent of Alice in Studio, and `read` one that may only read. */
export async function setup(t: Test, { render, url, cast = invite() }: Partial<Setup> = {}) {
  const { people, org, alice, bob } = cast;
  const key = people.allow(alice.id, { organization: org });
  const read = people.allow(alice.id, { organization: org, scopes: ["read"] });
  const { app, close } = await createVideo({
    ...{ origin, people, database: url ?? (await database(t)) },
    ...(render && { render }),
  });
  atEnd(t, close);
  const client = (token: string) =>
    createClient({ origin, token, fetch: async (url, init) => app.request(url.toString(), init) });
  /** Sends JSON below `/v1` as an agent. */
  const send = (token: string, method: string, path: string, body?: object) =>
    app.request("/v1" + path, {
      method,
      headers: bearer(token),
      body: method === "POST" ? JSON.stringify(body ?? {}) : null,
    });
  /** Calls MCP without a session, as Kit does. */
  async function rpc(token: string, method: string, params: object = {}) {
    const response = await app.request("/mcp", {
      method: "POST",
      headers: {
        ...bearer(token),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (response.status !== 200) throw Error(method + " gave " + response.status);
    return z.object({ result: z.unknown() }).parse(await response.json()).result;
  }
  const tools = async (token = key) => toolList.parse(await rpc(token, "tools/list")).tools;
  const resources = async (token = key) => resourceList.parse(await rpc(token, "resources/list")).resources;
  /** The page of the compact editor, as a chat app gets it. */
  async function panel(token = key) {
    const { uri } = must((await resources(token))[0], "the panel");
    return resource.parse(await rpc(token, "resources/read", { uri })).contents[0].text;
  }
  const call = async (token: string, name: string, input: object) =>
    toolResult.parse(await rpc(token, "tools/call", { name, arguments: input }));
  /** Alice gives Bob a role in the browser, or takes it away. */
  const share = (video: string, role: string | null, cookie = alice.cookie) =>
    app.request("/api/videos/" + video + "/sharing", {
      method: role ? "POST" : "DELETE",
      headers: { cookie, origin, "content-type": "application/json" },
      body: JSON.stringify({ principal: bob.in(org), ...(role && { role }) }),
    });
  return {
    ...cast,
    app,
    key,
    read,
    client,
    sdk: client(key),
    send,
    tools,
    resources,
    panel,
    call,
    share,
  };
}
const toolList = z.object({
  tools: z.array(
    z.looseObject({
      name: z.string(),
      description: z.string(),
      inputSchema: z.looseObject({
        properties: z.record(z.string(), z.unknown()).default({}),
        required: z.array(z.string()).default([]),
      }),
      annotations: z.looseObject({ readOnlyHint: z.boolean(), destructiveHint: z.boolean() }),
      _meta: z.looseObject({
        kit: z.custom<Action["kit"]>((kit) => typeof kit === "object"),
        ui: z.object({ resourceUri: z.string() }).optional(),
      }),
    }),
  ),
});
const resourceList = z.object({ resources: z.array(z.object({ uri: z.string(), mimeType: z.string() })) });
const resource = z.object({ contents: z.tuple([z.object({ text: z.string() })]) });
const toolResult = z.object({
  isError: z.boolean().default(false),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional(), data: z.string().optional() })),
  _meta: z.object({ kit: z.record(z.string(), z.unknown()) }).optional(),
});

/** An agent of somebody, for tests that use the store directly. Without an organization it is personal work. */
export function actor(name: string, organization: string | null = "studio", connection = "claude"): Actor {
  const id = name.toLowerCase();
  return {
    person: { id, name, email: id + "@example.com", confirmed: true },
    organization,
    organizations: organization
      ? [
          {
            id: organization,
            name: organization,
            role: "member",
            rules: { shareOutside: false, sharePublicly: false },
          },
        ]
      : [],
    principals: organization ? [`person:${id}`, `member:${organization}:${id}`] : [`person:${id}`],
    signedOutAt: null,
    scopes: ["read", "write"],
    agent: { id: connection, name: connection },
  };
}

/** A folder that is gone after the test. */
export function folder(t: Test) {
  const path = mkdtempSync(join(tmpdir(), "video-test-"));
  atEnd(t, () => rmSync(path, { recursive: true, force: true }));
  return path;
}

export const ffmpeg = (...args: string[]) =>
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", ...args, "-"], { maxBuffer: 32 * 1024 * 1024 });
export const tone = (seconds: number, hertz = 440) =>
  ffmpeg(`sine=frequency=${hertz}:duration=${seconds}`, "-f", "wav");
/** One second of black and then one of white. */
export const blackThenWhite = (frames = 24) =>
  ffmpeg(
    ["black", "white"].map((color) => `color=${color}:s=320x180:r=${frames}:d=1[${color}];`).join("") +
      "[black][white]concat=n=2:v=1:a=0",
    ...["-c:v", "libx264", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4"],
  );

/** The answer has this part. A list has to be given in full, where `partialDeepStrictEqual` alone accepts more in it. */
export function has(answer: unknown, part: unknown) {
  assert.partialDeepStrictEqual(answer, part);
  if (Array.isArray(part) && Array.isArray(answer)) assert.equal(answer.length, part.length);
  if (part && typeof part === "object")
    for (const [key, inner] of Object.entries(part)) has(Reflect.get(Object(answer), key), inner);
}
/** For files. `deepEqual` takes minutes to show the difference between two of them. */
export const sameFile = (found: Uint8Array, sent: Uint8Array) =>
  assert.ok(Buffer.from(found).equals(sent), `Not the file that was sent, which has ${sent.length} bytes`);
