/** The server as it runs, with pretend people and films, for the failure tests. They start it as a process of its own. */
import { copyFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pretendPeople } from "@agent-access/client/effect/testing";
import { runProduct } from "@miso-agent-stack/product/effect/node";
import { ready } from "@miso-agent-stack/testing/program";
import { Effect, Layer, Schema } from "effect";
import { HyperFrames, LongestSilence } from "../../src/film.ts";
import { listening } from "../../src/listening.ts";

const { PORT, FILM = "" } = process.env;
const origin = `http://127.0.0.1:${PORT}`;
process.env.ORIGIN = origin;
const people = pretendPeople({
  ...{ project: "video", origin, resource: `${origin}/mcp` },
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

const Timeline = Schema.fromJsonString(Schema.Struct({ title: Schema.String }));
/** The title of a video says what becomes of its film. Most are there at once. */
const films: typeof HyperFrames.Service = async (project, out) => {
  const text = await readFile(join(project, "timeline.json"), "utf8");
  const { title } = Schema.decodeSync(Timeline)(text);
  if (title.startsWith("unreadable")) return "This cannot be filmed.";
  // It does not hear either that nobody wants it any more.
  if (title.startsWith("silent")) return new Promise(() => {});
  await copyFile(FILM, out);
  return null;
};

const answers = Effect.gen(function* () {
  yield* listening(() => people.layer);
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
    more: { alice: alice.cookie, bob: bob.in(studio) },
    controls: {
      leave: () => people.leave(bob.id, studio),
      come: () => people.join(bob.id, studio),
    },
  });
});
runProduct(
  answers.pipe(
    Effect.provideService(HyperFrames, films),
    Effect.provideService(LongestSilence, "5 seconds"),
  ),
  Layer.empty,
);
