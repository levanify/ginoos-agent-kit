/** The server as it runs, with pretend people, for the failure tests. They start it as a process of its own. */
import { pretendPeople } from "@agent-access/client/testing";
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { ready } from "@miso-agent-stack/testing/program";
import { Effect } from "effect";
import { tablesApp, tablesLayer } from "../../src/effect.ts";
import { openStore, peopleOf } from "../../src/index.ts";

const origin = `http://127.0.0.1:${process.env.PORT}`,
  people = pretendPeople(peopleOf(origin)),
  studio = people.organization("Studio"),
  ann = people.person("Ann", studio),
  ben = people.person("Ben", studio),
  zoe = people.person("Zoe", people.organization("Elsewhere"));
const agent = (
  { id }: { readonly id: string },
  ...scopes: readonly ("read" | "write" | "publish")[]
) => ({
  authorization: `Bearer ${people.allow(id, { scopes })}`,
});

/** The program that it may send to has many addresses. */
const hosts = Array.from({ length: 250 }, (_, at) => `127.0.1.${at + 1}:${process.env.FAR_PORT}`);

const database = await openStore({ url: process.env.DATABASE_URL ?? "" });
const answers = Effect.gen(function* () {
  yield* serve(tablesApp(origin), {
    port: Number(process.env.PORT),
    host: "127.0.0.1",
    lastAnswers: "3 seconds",
  });
  ready({
    origin,
    callers: {
      able: agent(ann, "read", "write", "publish"),
      without: {
        read: agent(ann, "write", "publish"),
        write: agent(ann, "read", "publish"),
        publish: agent(ann, "read", "write"),
      },
      nobody: agent(ann),
      elsewhere: agent(zoe, "read", "write", "publish"),
      losing: agent(ben, "read", "write", "publish"),
    },
    more: { owner: ann.cookie, ben: ben.in(studio), ann: `<@${ann.id}>` },
  });
});
runProduct(
  answers,
  tablesLayer({
    ...{
      origin,
      database,
      people,
      secret: "only for tests, and long enough for them",
    },
    sendTo: hosts,
    // It never answers, so what is asked keeps waiting.
    ai: () => new Promise(() => undefined),
  }),
  { longestStop: "9 seconds", logs: "whole" },
);
