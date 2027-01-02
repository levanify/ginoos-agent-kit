/** The server as it runs, with pretend people, for the failure tests. They start it as a process of its own. */
import { pretendPeople } from "@agent-access/client/effect/testing";
import { Database } from "@miso-agent-stack/database/effect";
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { ready } from "@miso-agent-stack/testing/program";
import { Effect, Layer } from "effect";
import { liveWith } from "../../src/live.ts";
import { product, projectAt } from "../../src/product.ts";
import { STEPS } from "../../src/schema.ts";
import { appAt } from "../../src/server.ts";
import { readSettings } from "../../src/settings.ts";

const services = Layer.unwrap(
  Effect.map(readSettings(), ({ port, database: { url, pool } }) => {
    const origin = `http://127.0.0.1:${port}`;
    const saved = Database.layer({ url, pool, name: product.handle, migrations: STEPS });
    return liveWith(origin, saved, people.layer);
  }),
);
const people = pretendPeople(projectAt(`http://127.0.0.1:${process.env.PORT}`));
const studio = people.organization("Studio");
const other = people.organization("Other");
const alice = people.person("Alice", studio);
const bob = people.person("Bob", studio);
const olga = people.person("Olga", other);
const agent = (person: string, organization: string, ...scopes: ("read" | "write")[]) => ({
  authorization: `Bearer ${people.allow(person, { organization, scopes })}`,
});

const answers = Effect.gen(function* () {
  const { port, host } = yield* readSettings();
  const origin = `http://127.0.0.1:${port}`;
  yield* serve(appAt(origin), { port, host });
  ready({
    origin,
    callers: {
      able: agent(alice.id, studio, "read", "write"),
      without: { read: agent(alice.id, studio, "write"), write: agent(alice.id, studio, "read") },
      nobody: agent(alice.id, studio),
      elsewhere: agent(olga.id, other, "read", "write"),
      losing: agent(bob.id, studio, "read", "write"),
    },
    more: { studio, owner: alice.cookie, bob: bob.in(studio) },
  });
});
runProduct(answers, services);
