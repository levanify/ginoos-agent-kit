/** The server as it runs, with pretend people, for the failure tests. They start it as a process of its own. */
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { People } from "@agent-access/client/effect";
import { pretendPeople } from "@agent-access/client/effect/testing";
import { ready } from "@agent-kit/testing/program";
import { Effect, Layer } from "effect";
import pg from "pg";

// The code names its files as they are called once it is built.
registerHooks({
  resolve: (name, context, next) =>
    next(
      /\/products\/memory\/(src|tests)\//.test(context.parentURL ?? "") && name.startsWith(".")
        ? name.replace(/\.js$/, ".ts")
        : name,
      context,
    ),
});
const { runServer } = await import("../../src/server/main.js");

const { PORT, DATABASE_URL = "", CALLERS } = process.env;
const origin = `http://127.0.0.1:${PORT}`;
const pretend = pretendPeople({
  ...{ project: "memory", origin, resource: `${origin}/mcp` },
  scopes: ["read", "write"],
});
const studio = pretend.organization("Studio");
const alice = pretend.person("Alice", studio);
const olga = pretend.person("Olga", pretend.organization("Other"));

/** Keys of agents begin as those of Agent Access do. */
const people = Layer.effect(
  People,
  Effect.map(People, (people) => ({
    ...people,
    agent: (request: Request) => {
      const headers = new Headers(request.headers);
      headers.set("authorization", headers.get("authorization")?.replace(" aak_", " ") ?? "");
      return people.agent(new Request(request.url, { headers }));
    },
  })),
).pipe(Layer.provide(pretend.layer));
const agent = (person: string, ...scopes: ("read" | "write")[]) => ({
  authorization: `Bearer aak_${pretend.allow(person, { name: "Codex", organization: null, scopes })}`,
});
const onPage = (cookie: string) => ({ cookie, origin });

const anAgent = agent(alice.id, "read", "write");
const nobody = agent(alice.id);
const callers = {
  agents: {
    able: anAgent,
    without: { read: agent(alice.id, "write"), write: agent(alice.id, "read") },
    nobody,
    elsewhere: agent(olga.id, "read", "write"),
    losing: agent(alice.id, "read", "write"),
  },
  person: {
    able: onPage(alice.cookie),
    without: {
      "a session": onPage("agent_access=of-nobody"),
      "being the person": anAgent,
      "a page of this server": { cookie: alice.cookie },
    },
    nobody,
    elsewhere: onPage(olga.cookie),
    losing: onPage(alice.cookie),
  },
};
/** Each has a memory of their own, with turns that wait for the model. */
const waiting = Array.from({ length: 12 }, (_, at) => pretend.person(`Waiting ${at}`));

Object.assign(process.env, {
  AGENT_MEMORY_DATABASE_URL: DATABASE_URL,
  AGENT_MEMORY_LLM: `command:${process.execPath} ${fileURLToPath(new URL("model.ts", import.meta.url))}`,
});
await runServer(
  process.env,
  {
    ...{ database: "", models: "", ownerKey: () => "" },
    people,
  },
  () =>
    ready({
      origin,
      callers: callers[CALLERS === "person" ? "person" : "agents"],
      controls: {
        /** That an agent was here is written down once a minute. Then it would be part of what it does, and sometimes not. */
        async seen() {
          const client = new pg.Client({ connectionString: DATABASE_URL });
          await client.connect();
          await client.query("update clients set last_seen_at = now() + interval '1 day'");
          await client.end();
        },
      },
      more: { owner: alice.cookie, waiting: waiting.map(({ cookie }) => cookie).join(" ") },
    }),
);
