# Effect in Miso Agent Stack

Every product is written with `effect` 4.2.3. This page has only our choices, each with its smallest example. For the rest read
`node_modules/effect/AGENTS.md` and look in `node_modules/effect/src`. Do not write Effect from memory: many names changed in version 4.
The examples are one small product, and `tests/effect-guide.test.ts` compiles and checks it. A whole one is `agent-kit-new-template`.

## Where code goes

`map` in `standard.json` says what each folder holds, and its kind. [May import](repository-standard.md#the-folder-map): edge → actions → services → rules → data.

## Data and errors (`data`)

IDs are branded, so an ID of one thing cannot be used for another. Data from outside is decoded once, at the edge. Inside, trust the type.
An error that the caller can act on is a `refusal`: a status, a code for programs, and `next`, which says what to do. No secret in it: logs show it.
The product package has common ones ready: `NotFound`, `Conflict`, `Invalid`, `NotAllowed`, `Unavailable`. Make one of your own when code has to tell it apart.

```ts
// src/note.ts
import { refusal } from "@miso-agent-stack/product/effect";
import { Schema } from "effect";

export const NoteId = Schema.String.pipe(Schema.brand("NoteId"));
export type NoteId = typeof NoteId.Type;
export const Note = Schema.Struct({ id: NoteId, text: Schema.String });
export type Note = typeof Note.Type;

export class NoteNotFound extends refusal<NoteNotFound>()("NoteNotFound", { status: 404, code: "not_found" }) {}
export class NoteTooLong extends refusal<NoteTooLong>()("NoteTooLong", { status: 400, code: "too_long" }) {}
```

## Calculations (`rules`)

Plain functions, nothing async. What can go wrong is a `Result`. Time and random values come in as arguments. `plain` in `standard.json` has exceptions.

```ts
// src/rules.ts
import { Result } from "effect";
import { type Note, NoteTooLong } from "./note.ts";

export const append = (note: Note, line: string): Result.Result<Note, NoteTooLong> => {
  const text = `${note.text}\n${line}`;
  return text.length > 10_000
    ? Result.fail(new NoteTooLong({ message: "The note would be too long.", next: "Start another note." }))
    : Result.succeed({ ...note, text });
};
```

## Product logic (`services`)

One service for one subject. Its layer is a const beside it, because who needs only the service must not load how it is made. Its key is the
package and the file. Methods are `Effect.fn("Notes.append")`, so a trace shows them. Take other services when the layer is built.

```ts
// src/notes.ts
import { Database, type DatabaseError } from "@miso-agent-stack/database/effect";
import { Context, Effect, Layer } from "effect";
import { Note, type NoteId, NoteNotFound, type NoteTooLong } from "./note.ts";
import { append } from "./rules.ts";

export class Notes extends Context.Service<
  Notes,
  {
    readonly read: (id: NoteId) => Effect.Effect<Note, NoteNotFound | DatabaseError>;
    readonly append: (id: NoteId, line: string) => Effect.Effect<Note, NoteNotFound | NoteTooLong | DatabaseError>;
  }
>()("agent-notes/notes") {}

export const notesLayer = Layer.effect(
  Notes,
  Effect.gen(function* () {
    const db = yield* Database;
    const read = Effect.fn("Notes.read")(function* (id: NoteId) {
      const note = yield* db.rows(Note).one("SELECT id, text FROM notes WHERE id = $1", [id]);
      if (note) return note;
      return yield* new NoteNotFound({ message: "There is no such note.", next: "Call list_notes." });
    });
    return Notes.of({
      read,
      append: Effect.fn("Notes.append")(function* (id, line) {
        const change = Effect.gen(function* () {
          const note = yield* read(id);
          const next = yield* Effect.fromResult(append(note, line));
          yield* db.run("UPDATE notes SET text = $2 WHERE id = $1", [id, next.text]);
          return next;
        });
        return yield* db.transaction(change, { lock: `note:${id}` });
      }),
    });
  }),
);
```

- **Errors.** Handle one by its name: `Effect.catchTag("NoteNotFound", ...)`. Never all at once: a new error would disappear too. A bug of
  ours is `Effect.die(new Error("what broke"))`. Nobody outside sees it. An error of the database never becomes one.
- **Loops.** One bad round must not end it: `round.pipe(Effect.ignoreCause({ log: true }), Effect.repeat(...))`. `Effect.ignore` lets bugs through.
- **Libraries with promises.** `Effect.tryPromise({ try: (signal) => ..., catch: (cause) => new Unavailable({ ... }) })`. Hand on the `signal`.
  Requests to other systems are the same, with `fetch(url, { signal })` inside `try`. Outside of an Effect `fetch` is refused.
- **Something that must be closed.** `Effect.acquireRelease` in the layer. Shared and costly: `RcMap`, with all that decides about rights in the key.
- **One at a time for one item.** `lock` of a transaction across servers, `makeLanes()` of the product package inside one process.
- **A change that may be sent twice.** `once` of the database package, with the `changeId` of the caller.
- **What must stay after a refusal**, such as a count of tries, is written outside of the transaction. A refusal undoes all of it.
- **Slow work that must survive a restart.** `Jobs.offer` in the transaction of the change. It may run twice, so never mail or a turn of an agent.
- **What only repeats.** `repeating(name, { every, longest }, work)`, which no error ends.
- **Many at once.** Always say how many: `Effect.forEach(ids, read, { concurrency: 4 })`.

## What people and agents can do (`actions`)

One definition. The MCP tool, the HTTP route and OpenAPI are made from it. `errors` lists the refusals of the product. Those of the
database need no mention. A new ID is `yield* newId` of the product package, and a test replaces it with `Ids`.

```ts
// src/actions.ts
import { action } from "@miso-agent-stack/product/effect";
import { Effect, Schema } from "effect";
import { Note, NoteId, NoteNotFound, NoteTooLong } from "./note.ts";
import { Notes } from "./notes.ts";

export const appendToNote = action({
  name: "append_to_note",
  description: "Adds a line at the end of a note.",
  scope: "write",
  path: "/notes/:note/lines",
  input: { note: NoteId, line: Schema.String },
  answer: Note,
  errors: [NoteNotFound, NoteTooLong],
  run: ({ note, line }) => Effect.flatMap(Notes, (notes) => notes.append(note, line)),
});
```

## Settings, start and promises (`settings`, `start`, `runtime`)

All settings are in one file. Secrets are `Config.Redacted`. The start file builds the layers once and runs the program with `runProduct`.
It closes them after the server has given its last answer. If you provide them yourself around `serve`, close the server first:
`Effect.provide(Effect.scoped(answers), services)`. Without `Effect.scoped`, a request that still runs loses its database.
How the edge puts actions behind HTTP and MCP (`product`, `httpApp`, `mcpRoute`) is in `packages/product/README.md` of agent-kit.

```ts
// src/settings.ts
import { settings } from "@miso-agent-stack/product/effect";
import { Config } from "effect";

export const readSettings = settings({
  port: Config.Port("PORT").pipe(Config.withDefault(4700)),
  ownerKey: Config.option(Config.Redacted("OWNER_KEY")),
});
```

A package that others import keeps its functions with promises. They are in the one file of kind `runtime`, which also has the public
class of errors if that extends `Error`. Old code that has not moved calls new code only through this file.

```ts
// src/promises.ts
import { Database } from "@miso-agent-stack/database/effect";
import { bridge } from "@miso-agent-stack/product/effect";
import { Effect, Layer } from "effect";
import type { Note, NoteId } from "./note.ts";
import { Notes, notesLayer } from "./notes.ts";

export const openNotes = (url: string) => {
  const database = Database.layer({ name: "notes", url, migrations: [] });
  const { run, close } = bridge(notesLayer.pipe(Layer.provide(database)));
  const read = (id: NoteId): Promise<Note> => run(Effect.flatMap(Notes, (notes) => notes.read(id)));
  return { read, close };
};
```

`close` waits for every `run` that began, so give it no work of your own beside `run`, and put one change into one `run`. What is asked afterwards rejects with an `Error`.

## Pages (`pages`)

One model, messages that say what happened, and one pure `update`. It returns side effects as data. The message has the change ID, so a second click does nothing.

```ts
// public/state.ts
export type Model = { readonly text: string; readonly saving: boolean };
export type Message = { readonly is: "save"; readonly changeId: string } | { readonly is: "saved"; readonly text: string };
export type Command = { readonly do: "save"; readonly text: string; readonly changeId: string };

export const update = (model: Model, message: Message): readonly [Model, readonly Command[]] => {
  if (message.is === "saved") return [{ text: message.text, saving: false }, []];
  if (model.saving) return [model, []];
  return [{ ...model, saving: true }, [{ do: "save", text: model.text, changeId: message.changeId }]];
};
```

## Tests

A test is an effect: `it.live("…", () => work)` of `@effect/vitest`. `it.effect` has a clock that stands still, and moves with `TestClock`. `testLayer` of the database makes a fresh one. [More for tests](../packages/testing/README.md), such as ten failures that every server has to survive.

```ts
// tests/time.test.ts
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

export const fiveMinutesInNoTime = Effect.gen(function* () {
  const waiting = yield* Effect.forkChild(Effect.sleep("5 minutes"));
  yield* TestClock.adjust("5 minutes");
  return yield* Fiber.join(waiting);
}).pipe(Effect.provide(TestClock.layer()));
```
