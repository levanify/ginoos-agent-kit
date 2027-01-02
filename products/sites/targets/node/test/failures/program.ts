/** The server as it runs, with pretend people, for the failure tests. They start it as a process of its own. */
import { pretendPeople } from "@agent-access/client/effect/testing";
import { ready } from "@miso-agent-stack/testing/program";
import { Effect } from "effect";
import { run } from "../../src/run.ts";
import { readSettings } from "../../src/settings.ts";

const { PORT = "" } = process.env;
const origin = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, {
  ...{ APP_ORIGIN: origin, SITES_HOST: `localhost:${PORT}` },
  MASTER_KEY: Buffer.alloc(32, "master").toString("base64"),
});
const people = pretendPeople({
  ...{ project: "agent-sites", origin, resource: `${origin}/mcp` },
  scopes: ["read", "write", "publish"],
});
const studio = people.organization("Studio");
const other = people.organization("Other");
const alice = people.person("Alice", studio);
const bob = people.person("Bob", studio);
const olga = people.person("Olga", other);
type Scope = "read" | "write" | "publish";
const agent = ({ id }: { id: string }, organization: string, ...scopes: Scope[]) => ({
  authorization: `Bearer ${people.allow(id, { organization, scopes })}`,
});

const settings = Effect.map(readSettings(), (read) => ({ ...read, people: people.layer }));
run(settings, () =>
  ready({
    origin,
    callers: {
      able: agent(alice, studio, "read", "write", "publish"),
      without: {
        read: agent(alice, studio, "write", "publish"),
        write: agent(alice, studio, "read", "publish"),
        publish: agent(alice, studio, "read", "write"),
      },
      nobody: agent(alice, studio),
      elsewhere: agent(olga, other, "read", "write", "publish"),
      losing: agent(bob, studio, "read", "write", "publish"),
    },
    // Who has a site is decided in Sites, by its owners.
    more: { owner: alice.cookie, loser: bob.in(studio) },
  }),
);
