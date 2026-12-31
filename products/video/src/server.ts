import { readFileSync } from "node:fs";
import { AccessError, answerSharing, type People, traceOf } from "@agent-access/client";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Action } from "./action.ts";
import { actions } from "./actions.ts";
import { page, studioModule } from "./browser.ts";
import { compose } from "./composition.ts";
import { invalid, Refusal } from "./engine.ts";
import { fileRoutes } from "./files.ts";
import { maxRequestBodySize, mcp, version } from "./mcp.ts";
import { openApi } from "./openapi.ts";
import { renderVideo } from "./render.ts";
import { reporter } from "./report.ts";
import { type Actor, openStore, type StoreOptions } from "./store.ts";
import type { Renderer } from "./worker.ts";

export function peopleOf(address: string) {
  const origin = new URL(address).origin;
  return { project: "video", origin, resource: origin + "/mcp", scopes: ["read", "write"] } as const;
}
export interface VideoOptions extends StoreOptions {
  origin: string;
  people: People;
  render?: Renderer;
}
const denied = () => new Refusal(403, "not_allowed", "This connection cannot perform this action.");
export async function createVideo({
  origin: address,
  people,
  render = renderVideo,
  ...options
}: VideoOptions) {
  const { origin } = peopleOf(address);
  const store = await openStore(options);
  // What an upload that nobody saved, or an edit, left behind in a bucket.
  const sweep = () => store.sweep().catch((error) => console.error("Old files stay for now", error));
  const sweeping = setInterval(() => void sweep(), 60 * 60_000);
  sweeping.unref();
  const available = actions(store, render, origin);
  const files = fileRoutes(store);
  const spec = openApi(origin, available, files);
  const reported = reporter(people);
  /** What anybody does with an action, over MCP or HTTP. */
  const perform = (actor: Actor, action: Action, input: { video?: unknown }) =>
    reported(actor, action.name, input.video, () => action.run(actor, input));
  /** The agent that sent this, or the answer that makes it sign in. */
  async function agentOf(request: Request): Promise<Actor | Response> {
    const agent = await people.agent(request);
    return agent instanceof Response ? agent : { ...agent, trace: traceOf(request) };
  }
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
  const assets = new Map<string, URL>([
    ["share-element.js", new URL(import.meta.resolve("@agent-access/client/share-element"))],
    ["share-words.js", new URL("share-words.js", import.meta.resolve("@agent-access/client/share-element"))],
    ["runtime.js", new URL(import.meta.resolve("@hyperframes/core/runtime"))],
  ]);
  app.get("/static/studio.css", (c) => c.body(page("studio.css"), 200, { "Content-Type": "text/css" }));
  app.get("/static/studio/:file", (c) => {
    const code = studioModule(c.req.param("file"));
    return code === null ? c.notFound() : c.body(code, 200, { "Content-Type": "text/javascript" });
  });
  app.get("/static/:file", (c) => {
    const name = c.req.param("file");
    const f =
      assets.get(name) ??
      (/^(?:hyperframes-player|chunk-[A-Z0-9]+|parent-audio-[A-Z0-9]+|hyperframe\.runtime\.iife)\.js$/.test(
        name,
      )
        ? new URL(name, import.meta.resolve("@hyperframes/player"))
        : null);
    if (!f) return c.notFound();
    return c.body(readFileSync(f, "utf8"), 200, { "Content-Type": "text/javascript" });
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
    return next();
  });
  app.get("/", (c) => c.redirect("/studio"));
  app.get("/studio", async (c) => {
    if (!(await people.who(c.req.raw))) return people.ask(c.req.raw);
    c.header("X-Frame-Options", "SAMEORIGIN");
    return c.html(page("studio.html"));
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
    return next();
  });
  app.get("/api/me", (c) => {
    const a = c.get("actor");
    return c.json({ name: a.person.name, organizations: a.organizations, mode: people.kind });
  });
  app.on(["GET", "POST", "DELETE"], "/api/videos/:video/sharing", async (c) => {
    const a = c.get("actor"),
      id = c.req.param("video") ?? "",
      v = await store.read(a, id);
    const { role, organization } = await store.access(a, id);
    if (!organization) throw denied();
    return answerSharing(people, c.req.raw, a, {
      name: v.title,
      url: origin + "/studio#" + id,
      organization,
      publicly: false,
      roles: role === "owner" ? ["viewer", "commenter", "editor"] : [],
      list: () => store.shares(a, id),
      put: (share) => store.share(a, id, share),
      remove: (principal) => store.unshare(a, id, principal),
    });
  });
  app.get("/api/videos/:video/preview", async (c) => {
    const a = c.get("actor"),
      id = c.req.param("video"),
      v = await store.read(a, id);
    const html = await compose(v, await store.assets(a, id), "/api/videos/" + id + "/files/");
    return c.html(html.replace("</head>", '<script src="/static/runtime.js"></script></head>'));
  });
  app.use("/v1/*", async (c, next) => {
    const actor = await agentOf(c.req.raw);
    if (actor instanceof Response) return actor;
    c.set("actor", actor);
    return next();
  });
  app.all("/mcp", async (c) => {
    const actor = await agentOf(c.req.raw);
    if (actor instanceof Response) return actor;
    return mcp(c.req.raw, actor.scopes, available, (action, input) => perform(actor, action, input));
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
        const { data, image } = await perform(c.get("actor"), action, { ...input, ...c.req.param() });
        return c.json(image ? { ...data, image } : data);
      });
    for (const { method, path, scope, spec, answer } of files)
      app.on(method, prefix + path, (c) => {
        const actor = c.get("actor");
        const video = c.req.param("video") ?? "";
        return reported(actor, spec.operationId, video, () => {
          if (!actor.scopes.includes(scope)) throw denied();
          return answer(actor, video, c);
        });
      });
  }
  async function close() {
    clearInterval(sweeping);
    await store.close();
  }
  return { app, close };
}
