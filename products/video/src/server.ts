import { readFileSync } from "node:fs";
import { AccessError, answerSharing, type People } from "@agent-access/client";
import { zipSync } from "fflate";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { actions, type Renderer } from "./actions.ts";
import { compose, mediaPath, projectFiles, shapeFile, threeFile } from "./composition.ts";
import { invalid, Refusal, revision, title, videoId } from "./engine.ts";
import { maxRequestBodySize, mcp, version } from "./mcp.ts";
import { openApi } from "./openapi.ts";
import { probe, renderVideo } from "./render.ts";
import { type Actor, openStore } from "./store.ts";

export function peopleOf(address: string) {
  const origin = new URL(address).origin;
  return { project: "video", origin, resource: origin + "/mcp", scopes: ["read", "write"] } as const;
}
export interface VideoOptions {
  origin: string;
  database: string;
  people: People;
  render?: Renderer;
}
const denied = () => new Refusal(403, "not_allowed", "This connection cannot perform this action.");
const local = (name: string) => new URL("../public/" + name, import.meta.url);
function binary(bytes: Uint8Array, type: string, range?: string) {
  const headers = new Headers({
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (!range) return new Response(new Uint8Array(bytes), { headers });
  const match = /^bytes=(\d+)-(\d*)$/.exec(range);
  const from = Number(match?.[1]),
    to = match?.[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
  if (!match || from > to)
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + bytes.length } });
  headers.set("Content-Range", `bytes ${from}-${to}/${bytes.length}`);
  return new Response(new Uint8Array(bytes.subarray(from, to + 1)), { headers, status: 206 });
}
export function createVideo({ origin: address, database, people, render = renderVideo }: VideoOptions) {
  const { origin } = peopleOf(address);
  const store = openStore(database);
  const available = actions(store, render, origin);
  const spec = openApi(origin, available);
  const app = new Hono<{ Variables: { actor: Actor } }>();
  app.onError((e, c) => {
    if (e instanceof Refusal) return c.json({ error: { code: e.refused, message: e.message } }, e.status);
    if (e instanceof AccessError)
      return c.json({ error: { code: e.code, message: "Access check failed." } }, e.status);
    console.error(e);
    return c.json({ error: { code: "internal", message: "Video request failed." } }, 500);
  });
  app.get("/healthz", (c) => c.json({ ok: true, version }));
  app.get("/v1/openapi.json", (c) => c.json(spec));
  const files = new Map<string, URL>([
    ["studio.js", local("studio.js")],
    ["studio.css", local("studio.css")],
    ["share-element.js", new URL(import.meta.resolve("@agent-access/client/share-element"))],
    ["share-words.js", new URL("share-words.js", import.meta.resolve("@agent-access/client/share-element"))],
    ["runtime.js", new URL(import.meta.resolve("@hyperframes/core/runtime"))],
  ]);
  app.get("/static/:file", (c) => {
    const name = c.req.param("file");
    const f =
      files.get(name) ??
      (/^(?:hyperframes-player|chunk-[A-Z0-9]+|parent-audio-[A-Z0-9]+|hyperframe\.runtime\.iife)\.js$/.test(
        name,
      )
        ? new URL(name, import.meta.resolve("@hyperframes/player"))
        : null);
    if (!f) return c.notFound();
    return c.body(readFileSync(f, "utf8"), 200, {
      "Content-Type": name.endsWith(".css") ? "text/css" : "text/javascript",
    });
  });
  app.use("*", async (c, next) => {
    const upload = c.req.method === "POST" && /^\/(?:api|v1)\/videos\/[a-f0-9-]+\/media$/.test(c.req.path);
    const inline = c.req.path === "/mcp" || /^\/(?:api|v1)\/videos\/[a-f0-9-]+\/import$/.test(c.req.path);
    const maxSize = upload ? 32 * 1024 * 1024 : inline ? maxRequestBodySize : 64 * 1024;
    return bodyLimit({
      maxSize,
      onError: (c) => c.json({ error: { code: "limit", message: "Payload too large." } }, 413),
    })(c, next);
  });
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    c.header("X-Content-Type-Options", "nosniff");
    const response = await people.handle(c.req.raw);
    if (response) return response;
    const from = c.req.header("Origin");
    if (from !== undefined && from !== origin) throw denied();
    await next();
  });
  app.get("/", (c) => c.redirect("/studio"));
  app.get("/studio", async (c) => {
    if (!(await people.who(c.req.raw))) return people.ask(c.req.raw);
    c.header("X-Frame-Options", "SAMEORIGIN");
    return c.html(readFileSync(local("studio.html"), "utf8"));
  });
  app.get("/connect", async (c) => {
    const who = await people.who(c.req.raw);
    return who ? c.json(await people.connecting(who)) : people.ask(c.req.raw);
  });
  app.use("/api/*", async (c, next) => {
    const identity = await people.who(c.req.raw);
    if (!identity) return c.json({ error: { message: "Sign in again." } }, 401);
    const organization = c.req.header("X-Organization") ?? identity.organizations[0]?.id ?? null;
    if (organization !== null && !identity.organizations.some((o) => o.id === organization)) throw denied();
    if (c.req.method !== "GET" && c.req.header("Origin") !== origin) throw denied();
    c.set("actor", { ...identity, organization, scopes: ["read", "write"] });
    await next();
  });
  app.get("/api/me", (c) => {
    const a = c.get("actor");
    return c.json({ name: a.person.name, organizations: a.organizations, mode: people.kind });
  });
  app.on(["GET", "POST", "DELETE"], "/api/videos/:video/sharing", async (c) => {
    const a = c.get("actor"),
      id = c.req.param("video")!,
      v = store.read(a, id);
    const { role, organization } = store.access(a, id);
    if (!organization) throw denied();
    return answerSharing(people, c.req.raw, a, {
      name: v.title,
      url: origin + "/studio#" + id,
      organization,
      publicly: false,
      roles: role === "owner" ? ["viewer", "commenter", "editor"] : [],
      list: async () => store.shares(id),
      put: async (share) => store.share(id, share),
      remove: async (principal) => store.remove(id, principal),
    });
  });
  app.get("/api/videos/:video/preview", async (c) => {
    const a = c.get("actor"),
      id = c.req.param("video")!,
      v = store.read(a, id);
    const html = await compose(v, store.assets(a, id), "/api/videos/" + id + "/files/");
    return c.html(html.replace("</head>", '<script src="/static/runtime.js"></script></head>'));
  });
  app.use("/v1/*", async (c, next) => {
    const actor = await people.agent(c.req.raw);
    if (actor instanceof Response) return actor;
    c.set("actor", actor);
    await next();
  });
  app.all("/mcp", async (c) => {
    const actor = await people.agent(c.req.raw);
    if (actor instanceof Response) return actor;
    return mcp(c.req.raw, actor, available);
  });
  for (const prefix of ["/v1", "/api"]) {
    for (const action of available)
      app.on(action.method, prefix + action.path, async (c) => {
        let input: unknown = c.req.query();
        if (action.method === "POST") {
          const body = await c.req.text();
          try {
            input = body ? JSON.parse(body) : {};
          } catch {
            invalid("Expected a JSON object.");
          }
        }
        if (!input || typeof input !== "object" || Array.isArray(input) || Object.hasOwn(input, "video"))
          invalid("Supply a JSON object with the video ID only in the path.");
        const { data, image } = await action.run(c.get("actor"), { ...input, ...c.req.param() });
        return c.json(image ? { ...data, image } : data);
      });
    app.post(prefix + "/videos/:video/media", async (c) => {
      const a = c.get("actor"),
        id = c.req.param("video")!;
      if (!a.scopes.includes("write")) throw denied();
      store.access(a, id, "editor");
      const name = title.safeParse(c.req.query("name"));
      if (!name.success) invalid("Supply a file name.");
      const data = new Uint8Array(await c.req.arrayBuffer());
      const meta = await probe(data, name.data, c.req.header("Content-Type") ?? "");
      return c.json(store.add(a, id, meta, data));
    });
    app.get(prefix + "/videos/:video/files/:file", (c) => {
      const a = c.get("actor"),
        id = c.req.param("video")!,
        name = c.req.param("file");
      if (!a.scopes.includes("read")) throw denied();
      const media = store.assets(a, id);
      if (name === "shape.js" || name === "three.core.js")
        return c.body(readFileSync(name === "shape.js" ? shapeFile : threeFile, "utf8"), 200, {
          "Content-Type": "text/javascript",
        });
      const m = media.find((item) => mediaPath(item) === name);
      if (!m) return c.notFound();
      return binary(store.asset(a, id, m.id), m.type, c.req.header("Range"));
    });
    app.get(prefix + "/videos/:video/source", async (c) => {
      const a = c.get("actor"),
        id = c.req.param("video")!;
      if (!a.scopes.includes("read")) throw denied();
      const v = store.read(a, id);
      const files = await projectFiles(v, store.assets(a, id), (asset) => store.asset(a, id, asset));
      return c.body(new Uint8Array(zipSync(files, { level: 0 })), 200, {
        "Content-Type": "application/zip",
        "Content-Disposition": "attachment; filename=video-r" + v.revision + ".zip",
      });
    });
    app.get(prefix + "/videos/:video/exports/:revision", (c) => {
      const a = c.get("actor");
      if (!a.scopes.includes("read")) throw denied();
      const id = videoId.safeParse(c.req.param("video")),
        rev = revision.safeParse(Number(c.req.param("revision")));
      if (!id.success || !rev.success) invalid("Invalid ID or revision.");
      return binary(store.video(a, id.data, rev.data), "video/mp4", c.req.header("Range"));
    });
  }
  return { app, close: store.close };
}
