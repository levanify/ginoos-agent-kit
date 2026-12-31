/** Who the members are, for whoever has the database. */
import { parseArgs } from "node:util";
import { runProduct } from "@agent-kit/product/effect/node";
import { Console, Effect, Layer, Redacted } from "effect";
import { CannotRun } from "./errors.ts";
import { databaseHere } from "./live.ts";
import { type Members, membersIn } from "./members.ts";
import { LOCAL, OrganizationId } from "./session.ts";
import { Stored } from "./stored.ts";

const usage = new CannotRun({
  message: `Expected one of
  list
  role ID editor|viewer
  add NAME [editor|viewer]     only without Agent Access, like the next two
  rotate ID
  revoke ID
With --organization ID for an organization of Agent Access.`,
});

process.umask(0o077);
const {
  values: { organization = LOCAL },
  positionals: [command, subject, role],
} = parseArgs({
  allowPositionals: true,
  options: { organization: { type: "string" } },
});
const local = organization === LOCAL;
/** What to do, chosen before the database opens. It says itself what there is to show. */
const choose = Effect.suspend(() => {
  if (command === "list")
    return Effect.succeed((members: Members) =>
      Effect.flatMap(members.list, Console.table),
    );
  if (command === "role" && subject && role)
    return Effect.succeed((members: Members) => members.setRole(subject, role));
  if (command === "add" && subject && local)
    return Effect.succeed((members: Members) =>
      Effect.flatMap(members.add(subject, role), ({ id, token }) =>
        Console.log({ id, token: Redacted.value(token) }),
      ),
    );
  if (command === "rotate" && subject && local)
    return Effect.succeed((members: Members) =>
      Effect.flatMap(members.rotate(subject), (token) =>
        Console.log(Redacted.value(token)),
      ),
    );
  if (command === "revoke" && subject && local)
    return Effect.succeed((members: Members) => members.revoke(subject));
  return Effect.fail(usage);
});
const start = Effect.gen(function* () {
  const work = yield* choose;
  // Only the first member of all may make a new database.
  const database = databaseHere({ create: command === "add" });
  yield* Effect.flatMap(Stored, (stored) =>
    stored
      .of(OrganizationId.make(organization))
      .write((rows) => work(membersIn(rows))),
  ).pipe(Effect.provide(Stored.layer.pipe(Layer.provide(database))));
});
runProduct(start, Layer.empty, { ends: true });
