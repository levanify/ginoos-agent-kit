/** The server as it runs, with pretend people, for the failure tests. They start it as a process of its own. */
import { pretendPeople } from "@agent-access/client/testing";
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { ready } from "@miso-agent-stack/testing/program";
import { Duration, Effect, Layer } from "effect";
import { whiteboardApp, whiteboardLayer } from "../../src/effect.ts";
import { peopleOf } from "../../src/index.ts";
import { Patience } from "../../src/services/looks.ts";

const origin = `http://127.0.0.1:${process.env["PORT"]}`,
  people = pretendPeople(peopleOf(origin)),
  studio = people.organization("Studio"),
  ann = people.person("Ann", studio),
  ben = people.person("Ben", studio),
  zoe = people.person("Zoe", people.organization("Elsewhere"));
const agent = ({ id }: { readonly id: string }, ...scopes: readonly ("read" | "write")[]) => ({
  authorization: `Bearer ${people.allow(id, { scopes })}`,
});

const answers = Effect.gen(function* () {
  yield* serve(whiteboardApp(origin), {
    port: Number(process.env["PORT"]),
    host: "127.0.0.1",
    lastAnswers: "3 seconds",
  });
  ready({
    origin,
    callers: {
      able: agent(ann, "read", "write"),
      without: { read: agent(ann, "write"), write: agent(ann, "read") },
      nobody: agent(ann),
      elsewhere: agent(zoe, "read", "write"),
      losing: agent(ben, "read", "write"),
    },
    more: { owner: ann.cookie, ben: ben.in(studio) },
  });
});
runProduct(
  answers,
  whiteboardLayer({
    ...{ origin, people, database: process.env["DATABASE_URL"] ?? "" },
    // The look at every board that somebody has open would come in between what an action asks.
    checkEvery: 3_600_000,
  }).pipe(
    // Many of these servers start to draw at once, so the computer can be slow. What is drawn here is small.
    Layer.provide(Layer.succeed(Patience, Duration.minutes(2))),
  ),
  { longestStop: "9 seconds", logs: "whole" },
);
