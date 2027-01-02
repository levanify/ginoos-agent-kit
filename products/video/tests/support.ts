import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pretendPeople } from "@agent-access/client/testing";
import type { KitTool } from "@miso-agent-stack/product";
import { atEnd, type Ending, must } from "@miso-agent-stack/testing";
import { z } from "zod";
import { createClient } from "../src/client.ts";
import { createVideo, peopleOf, type Render } from "../src/server.ts";
import { database } from "./services.ts";

export { actor, database, folder, lasting, runs, sameFile } from "./services.ts";

export const origin = "http://localhost:4800";
export const options = peopleOf(origin);
export const bearer = (token: string) => ({ authorization: "Bearer " + token });

/** Two organizations. Alice is in both and Bob is in Studio. */
export function invite(people = pretendPeople(options)) {
  const org = people.organization("Studio");
  const other = people.organization("Other");
  return {
    people,
    org,
    other,
    alice: people.person("Alice", org, other),
    bob: people.person("Bob", org),
  };
}
type Setup = {
  render: Render;
  url: string;
  cast: ReturnType<typeof invite>;
  /** One that is running, for people it knows. The caller closes it. */
  server: Awaited<ReturnType<typeof createVideo>>;
};

/** A server for these people. `key` is an agent of Alice in Studio, and `read` one that may only read. */
export async function setup(
  t: Ending,
  { render, url, cast = invite(), server }: Partial<Setup> = {},
) {
  const { people, org, alice, bob } = cast;
  const key = people.allow(alice.id, { organization: org });
  const read = people.allow(alice.id, { organization: org, scopes: ["read"] });
  const { app, close } =
    server ??
    (await createVideo({
      ...{ origin, people, database: url ?? (await database(t)) },
      ...(render && { render }),
    }));
  if (!server) atEnd(t, close);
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
  const resources = async (token = key) =>
    resourceList.parse(await rpc(token, "resources/list")).resources;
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
        kit: z.custom<KitTool>((kit) => typeof kit === "object"),
        ui: z.object({ resourceUri: z.string() }).optional(),
      }),
    }),
  ),
});
const resourceList = z.object({
  resources: z.array(z.object({ uri: z.string(), mimeType: z.string() })),
});
const resource = z.object({ contents: z.tuple([z.object({ text: z.string() })]) });
const toolResult = z.object({
  isError: z.boolean().default(false),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  content: z.array(
    z.object({ type: z.string(), text: z.string().optional(), data: z.string().optional() }),
  ),
  _meta: z.object({ kit: z.record(z.string(), z.unknown()) }).optional(),
});

export const ffmpeg = (...args: string[]) =>
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", ...args, "-"], {
    maxBuffer: 32 * 1024 * 1024,
  });
export const tone = (seconds: number, hertz = 440) =>
  ffmpeg(`sine=frequency=${hertz}:duration=${seconds}`, "-f", "wav");
/** One second of black and then one of white. */
export const blackThenWhite = (frames = 24) =>
  ffmpeg(
    ["black", "white"]
      .map((color) => `color=${color}:s=320x180:r=${frames}:d=1[${color}];`)
      .join("") + "[black][white]concat=n=2:v=1:a=0",
    ...["-c:v", "libx264", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4"],
  );

/** The answer has this part. A list has to be given in full, where `partialDeepStrictEqual` alone accepts more in it. */
export function has(answer: unknown, part: unknown) {
  assert.partialDeepStrictEqual(answer, part);
  if (Array.isArray(part) && Array.isArray(answer)) assert.equal(answer.length, part.length);
  if (part && typeof part === "object")
    for (const [key, inner] of Object.entries(part)) has(Reflect.get(Object(answer), key), inner);
}
