import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { answerSharing, type People } from "@agent-access/client";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { perform, problemOf } from "./action.ts";
import { actions } from "./actions.ts";
import { mcp } from "./mcp.ts";
import { Refusal } from "./model.ts";
import { openApi } from "./openapi.ts";
import { pageOf, product, projectAt } from "./product.ts";
import { type Actor, openStore } from "./store.ts";

/** Enough for the longest note in every alphabet. */
const maxSize = 256 * 1024;
const file = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
const shareElement = import.meta.resolve("@agent-access/client/share-element");
const client = (name: string) => readFileSync(new URL(name, shareElement), "utf8");
const FILES = {
  "/style.css": ["text/css", file("style.css")],
  "/page.js": ["text/javascript", stripTypeScriptTypes(file("page.ts"))],
  "/share-element.js": ["text/javascript", client("share-element.js")],
  "/share-words.js": ["text/javascript", client("share-words.js")],
} as const;
const html = file("index.html").replaceAll("{{title}}", product.title);

export interface Options {
  origin: string;
  /** The path of the file, or `:memory:`. */
  database: string;
  people: People;
}
export function createServer({ origin: address, database, people }: Options) {
  const { origin } = projectAt(address);
  const store = openStore(database);
  const all = actions(store, origin);
  const spec = openApi(origin, all);
  const app = new Hono<{ Variables: { actor: Actor } }>();
  const refuse = (c: Context, { status, ...error }: ReturnType<typeof problemOf>) =>
    c.json({ error }, status);
  app.onError((error, c) => refuse(c, problemOf(error)));

  app.get("/healthz", (c) => {
    store.check();
    return c.json({ ok: true, version: product.version });
  });
  app.get("/v1/openapi.json", (c) => c.json(spec));
  for (const [path, [type, text]] of Object.entries(FILES))
    app.get(path, (c) => c.body(text, 200, { "content-type": type }));

  app.use(async (c, next) => {
    c.header("cache-control", "private, no-store");
    c.header("x-content-type-options", "nosniff");
    const from = c.req.header("origin");
    if (from !== undefined && from !== origin)
      throw new Refusal("not_allowed", `Open ${origin} and try there.`);
    return (await people.handle(c.req.raw)) ?? next();
  });
  app.use(bodyLimit({ maxSize, onError: () => fail("invalid", "This is too long.") }));
  app.get("/", async (c) => {
    if (!(await people.who(c.req.raw))) return people.ask(c.req.raw);
    c.header("content-security-policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    return c.html(html);
  });

  // Agents. Their token says in which organization they work.
  const agentOf = async (request: Request): Promise<Actor | Response> => {
    const agent = await people.agent(request);
    if (agent instanceof Response) return agent;
    const { organization } = agent;
    if (organization === null) return fail("not_allowed", "Connect again, and choose an organization.");
    return { ...agent, organization };
  };
  app.all("/mcp", async (c) => {
    const actor = await agentOf(c.req.raw);
    return actor instanceof Response ? actor : mcp(people, c.req.raw, actor, all);
  });
  app.use("/v1/*", async (c, next) => {
    const actor = await agentOf(c.req.raw);
    if (actor instanceof Response) return actor;
    c.set("actor", actor);
    return next();
  });

  // People, in the browser. Who was invited from outside is in no organization, and the shares let them in.
  app.get("/api/me", async (c) => {
    const who = await people.who(c.req.raw);
    if (!who) return fail("signed_out", "Sign in again.");
    const { person, organizations } = who;
    return c.json({ name: person.name, organizations, connecting: await people.connecting(who) });
  });
  app.use("/api/:organization/*", async (c, next) => {
    const who = await people.who(c.req.raw);
    if (!who) return fail("signed_out", "Sign in again.");
    if (c.req.method !== "GET" && c.req.header("origin") !== origin)
      return fail("not_allowed", `Open ${origin} and try there.`);
    c.set("actor", { ...who, organization: c.req.param("organization"), scopes: ["read", "write"] });
    return next();
  });
  app.on(["GET", "POST", "DELETE"], "/api/:organization/notes/:note/sharing", (c) => {
    const actor = c.get("actor");
    const { organization } = actor;
    const id = c.req.param("note");
    return answerSharing(people, c.req.raw, actor, {
      name: store.read(actor, id).title,
      url: pageOf(origin, organization, id),
      organization,
      publicly: false,
      roles: store.role(actor, id) === "owner" ? ["viewer", "editor", "owner"] : [],
      list: async () => store.shares(actor, id),
      put: async (share) => store.share(actor, id, share),
      remove: async (principal) => store.unshare(actor, id, principal),
    });
  });

  for (const prefix of ["/v1", "/api/:organization"])
    for (const action of all)
      app.on(action.method, prefix + action.path, async (c) => {
        const given = action.method === "GET" ? c.req.query() : readObject(await c.req.text());
        const { organization: _, ...inPath }: Record<string, string> = c.req.param();
        const input = { ...given, ...inPath };
        const { result, problem } = await perform(people, c.req.raw, action, c.get("actor"), input);
        return problem ? refuse(c, problem) : c.json(result.data);
      });

  return {
    app,
    /** When Agent Access knows what agents did, and everything is saved. */
    async close() {
      await people.recorded();
      store.close();
    },
  };
}
function readObject(text: string): object {
  try {
    const given: unknown = JSON.parse(text || "{}");
    if (typeof given === "object" && given !== null && !Array.isArray(given)) return given;
  } catch {
    // Says the same as for anything else that is no object.
  }
  return fail("invalid", "Send a JSON object.");
}
function fail(code: Refusal["code"], message: string): never {
  throw new Refusal(code, message);
}
