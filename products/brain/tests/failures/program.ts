/** The server as it runs, with pretend people, for the failure tests. They start it as a process of its own. */
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pretendPeople } from "@agent-access/client/effect/testing";
import { ready } from "@miso-agent-stack/testing/program";
import { Effect } from "effect";

// The code names its files as they are called once it is built.
registerHooks({
  resolve: (name, context, next) =>
    next(
      /\/products\/brain\/(src|tests)\//.test(context.parentURL ?? "") && name.startsWith(".")
        ? name.replace(/\.js$/, ".ts")
        : name,
      context,
    ),
});
const { start } = await import("../../src/cli/serve.js");
const { typed } = await import("../../src/cli/words.js");
const { settings } = await import("../../src/config.js");
const { projectOf } = await import("../../src/server/http.js");

const { PORT, DATABASE_URL = "", CALLERS } = process.env;
const origin = `http://127.0.0.1:${PORT}`;
const people = pretendPeople(projectOf(origin));
const studio = people.organization("Studio");
const member = (name: string) => people.person(name, studio);
/** Alice owns each brain, Eddie may edit it and Vera may look. Nobody shared anything with Zoe. */
const [alice, eddie, vera, zoe, bob] = [
  member("Alice"),
  member("Eddie"),
  member("Vera"),
  member("Zoe"),
  member("Bob"),
];
const olga = people.person("Olga", people.organization("Other"));

const agent = ({ id }: { id: string }, ...scopes: ("read" | "write")[]) => ({
  authorization: `Bearer ${people.allow(id, { scopes })}`,
});
const onPage = ({ cookie }: { cookie: string }) => ({ cookie, origin });
const signedOut = { cookie: "pretend-session=ofnobody", origin };
const callers = {
  agents: {
    able: agent(alice, "read", "write"),
    without: {
      read: agent(alice, "write"),
      write: agent(alice, "read"),
      "the role of an editor": agent(vera, "read", "write"),
    },
    nobody: agent(alice),
    elsewhere: agent(olga, "read", "write"),
    losing: agent(bob, "read", "write"),
  },
  people: {
    able: onPage(alice),
    without: {
      "a session": signedOut,
      "a brain that is shared with them": onPage(zoe),
      "a page of this server": { cookie: alice.cookie },
      "the role of an editor": onPage(vera),
      "the role of an owner": onPage(eddie),
    },
    nobody: signedOut,
    elsewhere: onPage(olga),
    losing: onPage(bob),
  },
};

/** An agent gets the tools that feed only if there is a brain that it may feed. */
async function aFirstBrain() {
  const headers = { ...onPage(alice), "content-type": "application/json" };
  const brains = new URL("/v1/brains", origin);
  const { brains: there } = (await (await fetch(brains, { headers })).json()) as {
    brains: unknown[];
  };
  if (!there.length)
    await fetch(brains, { headers, method: "POST", body: JSON.stringify({ name: "First" }) });
}

const home = join(tmpdir(), "brain-failures", new URL(DATABASE_URL).pathname);
const set = await Effect.runPromise(
  settings({
    ...{ HOST: "127.0.0.1", PORT, AGENT_BRAIN_DB: DATABASE_URL, AGENT_BRAIN_HOME: home },
    AGENT_BRAIN_LLM: `command:${process.execPath} ${fileURLToPath(new URL("model.ts", import.meta.url))}`,
  }),
);
start(set, typed(["serve"]), {
  people: people.layer,
  // So often that it is known what the server asks the database by itself.
  every: "1 second",
  async up() {
    await aFirstBrain();
    ready({
      origin,
      callers: callers[CALLERS === "people" ? "people" : "agents"],
      controls: {
        leave: () => people.leave(bob.id, studio),
        come: () => people.join(bob.id, studio),
      },
      more: {
        owner: alice.cookie,
        database: DATABASE_URL,
        editor: eddie.in(studio),
        viewer: vera.in(studio),
        losing: bob.in(studio),
        nobody: zoe.in(studio),
      },
    });
  },
});
