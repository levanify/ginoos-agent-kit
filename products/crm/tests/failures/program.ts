/** The server as it runs, with pretend people, for the failure tests. They start it as a process of its own. */
import { pretendPeople } from "@agent-access/client/effect/testing";
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { ready } from "@miso-agent-stack/testing/program";
import { Effect, Layer } from "effect";
import { databaseHere, together } from "../../src/live.ts";
import { appAt } from "../../src/web.ts";

const port = Number(process.env.PORT);
const origin = `http://127.0.0.1:${port}`;
const people = pretendPeople({
  ...{ project: "crm", origin, resource: `${origin}/mcp` },
  scopes: ["read", "write"],
});
const studio = people.organization("Studio");
const other = people.organization("Other");
const alice = people.person("Alice", studio);
const bob = people.person("Bob", studio);
const olga = people.person("Olga", other);
const agent = ({ id }: { id: string }, organization: string, ...scopes: ("read" | "write")[]) => ({
  authorization: `Bearer ${people.allow(id, { organization, scopes })}`,
});

const answers = Effect.gen(function* () {
  yield* serve(appAt(origin), { port, host: "127.0.0.1" });
  ready({
    origin,
    callers: {
      able: agent(alice, studio, "read", "write"),
      without: {
        read: agent(alice, studio, "write"),
        write: agent(alice, studio, "read"),
      },
      nobody: agent(alice, studio),
      elsewhere: agent(olga, other, "read", "write"),
      losing: agent(bob, studio, "read", "write"),
    },
    controls: {
      leave: () => people.leave(bob.id, studio),
      come: () => people.join(bob.id, studio),
    },
  });
});
const services = together(origin).pipe(
  Layer.provideMerge(databaseHere()),
  Layer.provide(people.layer),
);
runProduct(answers, services);
