/** The server as it runs, with pretend people, for the failure tests. They start it as a process of its own. */
import { pretendPeople } from "@agent-access/client/effect/testing";
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { ready } from "@miso-agent-stack/testing/program";
import { Effect, Layer, Option } from "effect";
import { kanbanApp } from "../../src/edge.js";
import { boardsIn } from "../../src/promises.js";
import { readSettings } from "../../src/settings.js";

const origin = `http://127.0.0.1:${process.env.PORT}`;
const people = pretendPeople({
  origin,
  resource: `${origin}/mcp`,
  scopes: ["read", "write"],
});
const team = people.organization("Team");
const other = people.organization("Other");
const anna = people.person("Anna", team);
const bob = people.person("Bob", team);
const carla = people.person("Carla", other);
const agent = ({ id }: { id: string }, organization: string, ...scopes: ("read" | "write")[]) => ({
  authorization: `Bearer ${people.allow(id, { organization, scopes })}`,
});

const answers = Effect.gen(function* () {
  const { port, host } = yield* readSettings(false);
  yield* serve(kanbanApp(origin), { port, host });
  ready({
    origin,
    callers: {
      able: agent(anna, team, "read", "write"),
      without: {
        read: agent(anna, team, "write"),
        write: agent(anna, team, "read"),
      },
      nobody: agent(anna, team),
      elsewhere: agent(carla, other, "read", "write"),
      losing: agent(bob, team, "read", "write"),
    },
    more: { anna: anna.id },
    controls: {
      leave: () => people.leave(bob.id, team),
      come: () => people.join(bob.id, team),
    },
  });
});
const boards = Layer.unwrap(
  Effect.map(readSettings(false), ({ databaseUrl, pool }) => {
    const url = Option.getOrThrow(databaseUrl);
    return boardsIn(url, { pool });
  }),
);
runProduct(answers, Layer.merge(people.layer, boards));
