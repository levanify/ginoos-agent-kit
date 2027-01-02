/** The server as it runs, with pretend people and a harness that calls no model. The failure tests start it as a process of its own. */
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pretendPeople } from "@agent-access/client/effect/testing";
import type { Harness, TurnContext } from "@levanify/harness-core/effect";
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { STUBBORN } from "@miso-agent-stack/testing/failures";
import { ready } from "@miso-agent-stack/testing/program";
import { Effect, Layer, Redacted, Schedule, Scope } from "effect";
import { startProgram } from "../../../harnesses/src/programs.ts";
import { harnessApp } from "../../src/app.ts";
import { databaseLayer } from "../../src/database.ts";
import { live } from "../../src/live.ts";
import { projectOf } from "../../src/people.ts";

const { PORT, DATABASE_URL = "", CALLERS } = process.env;
const port = Number(PORT);
const origin = `http://127.0.0.1:${port}`;
const people = pretendPeople(projectOf(origin));
const acme = people.organization("Acme");
const other = people.organization("Other");
const [ada, ben, olga] = [
  people.person("Ada", acme),
  people.person("Ben", acme),
  people.person("Olga", other),
];
people.project("Whiteboard", "https://boards.example/mcp");
const atKeyboard = ({ cookie }: { cookie: string }) => ({ cookie, origin });
const agent = ({ id }: { id: string }, organization: string, ...scopes: ("read" | "write")[]) => ({
  authorization: `Bearer ${people.allow(id, { organization, scopes })}`,
});

const say = (turn: TurnContext, text: string) => {
  const id = crypto.randomUUID();
  turn.complete({ type: "message", id, role: "assistant", text }, "completed");
};
/** Does what the message says: asks before it uses a tool, or starts a program that does not stop. */
const claude: Harness = {
  id: "claude",
  accepts: ["anthropic"],
  start: Effect.fnUntraced(function* () {
    const scope = yield* Effect.scope;
    return {
      id: crypto.randomUUID(),
      interrupt: Effect.void,
      run: Effect.fnUntraced(function* ({ text }, turn) {
        if (text.endsWith("ask first"))
          yield* Effect.orDie(turn.approve({ kind: "mcp", name: "add", server: "office" }));
        if (text.endsWith("stubborn")) {
          const wanted = {
            command: process.execPath,
            args: [STUBBORN],
            cwd: tmpdir(),
            env: process.env,
          };
          const { child } = yield* Scope.provide(startProgram(wanted), scope);
          // Its own child is there too.
          yield* Effect.repeat(
            Effect.sync(() => spawnSync("pgrep", ["-P", String(child.pid)]).status),
            { schedule: Schedule.spaced("50 millis"), until: (status) => status === 0 },
          );
          say(turn, "It runs.");
          return yield* Effect.never;
        }
        say(turn, "Done.");
        return { result: { status: "completed" }, usage: null };
      }),
    };
  }),
};

const setup = {
  ...{ origin, harnesses: [claude], dataDir: mkdtempSync(join(tmpdir(), "harness-failures-")) },
  masterKey: Redacted.make("the-master-key-of-the-failure-tests"),
  sharedKeys: [{ type: "anthropic" as const, apiKey: "sk-of-the-failure-tests" }],
};
const callers = {
  agents: {
    able: agent(ada, acme, "read", "write"),
    without: { read: agent(ada, acme, "write"), write: agent(ada, acme, "read") },
    nobody: agent(ada, acme),
    elsewhere: agent(olga, other, "read", "write"),
    losing: agent(ben, acme, "read", "write"),
  },
  people: {
    able: atKeyboard(ada),
    without: { "being there in person": agent(ada, acme, "read", "write") },
    nobody: agent(ada, acme),
    elsewhere: atKeyboard(olga),
    losing: atKeyboard(ben),
  },
};
const main = Effect.gen(function* () {
  yield* serve(harnessApp(setup), { port, host: "127.0.0.1" });
  ready({
    origin,
    callers: callers[CALLERS === "people" ? "people" : "agents"],
    more: { database: DATABASE_URL },
  });
});
const services = live(setup).pipe(
  Layer.provideMerge(databaseLayer({ url: DATABASE_URL })),
  Layer.provideMerge(people.layer),
);
runProduct(main, services, { longestStop: "9 seconds" });
