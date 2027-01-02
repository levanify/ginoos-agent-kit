/** Serves the CRM: the page, the API for programs, and MCP for agents. */
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { Console, Effect, Layer, Redacted } from "effect";
import { seed } from "./demo.ts";
import { CannotRun } from "./errors.ts";
import { alone, databaseAt, databaseHere, peopleAt, together } from "./live.ts";
import { membersIn } from "./members.ts";
import { LOCAL } from "./session.ts";
import { readServer } from "./settings.ts";
import { Stored } from "./stored.ts";
import { appAt } from "./web.ts";

process.umask(0o077);
const isDemo = process.argv.includes("--demo");

/** Somebody has to be able to sign in. Of several servers that start at once, one makes the first member. */
const firstMember = Effect.fnUntraced(function* (
  name: string,
  token: Redacted.Redacted | undefined,
) {
  const stored = yield* Stored;
  return yield* stored.of(LOCAL).write(
    Effect.fnUntraced(function* (rows) {
      const members = membersIn(rows);
      if ((yield* members.list).length) return undefined;
      return yield* members.add(name, "editor", token);
    }),
  );
});

const originOf = (origin: string | undefined, port: number) => origin ?? `http://localhost:${port}`;
/** Whether they come from Agent Access, or are only of this computer. */
const services = Layer.unwrap(
  Effect.gen(function* () {
    const { access, port, ...given } = yield* readServer();
    if (!access) {
      const place = isDemo ? databaseAt({ url: "memory:" }) : databaseHere();
      return alone.pipe(Layer.provideMerge(place));
    }
    if (isDemo)
      return yield* new CannotRun({
        message: "The demo runs without Agent Access. Remove its settings.",
      });
    const origin = originOf(given.origin, port);
    return together(origin).pipe(
      Layer.provideMerge(databaseHere()),
      // First, so that wrong settings leave no new database behind.
      Layer.provide(peopleAt(origin)),
    );
  }),
);
const start = Effect.gen(function* () {
  const { port, host, access, name, token, ...given } = yield* readServer();
  const origin = originOf(given.origin, port);
  const first = access
    ? undefined
    : yield* firstMember(name ?? "Alex Morgan", isDemo ? undefined : token);
  if (isDemo && first) yield* seed(first.id);
  yield* serve(appAt(origin), { port, host: host ?? "127.0.0.1" });
  const link =
    first && (isDemo || !token)
      ? `\nSave this private sign-in link. Shown once.\n${origin}/#token=${encodeURIComponent(Redacted.value(first.token))}`
      : "";
  yield* Console.log(`Agent CRM   ${origin}${link}`);
});
// The services stay until the last answer is given and every report is sent.
runProduct(start, services);
