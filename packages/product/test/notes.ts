/** A small product, for the tests of the edges. */
import { Context, Effect, Ref, Schema, Stream } from "effect";
import {
  type App,
  action,
  actionRoutes,
  type Entered,
  events,
  httpApp,
  mcpRoute,
  NotFound,
  openApiRoute,
  product,
  refusal,
  reply,
  route,
  SignedOut,
} from "../src/effect/index.ts";
import { panelPage } from "../src/page.ts";

export class Caller extends Context.Service<Caller, { readonly name: string }>()(
  "@miso-agent-stack/product/test/notes/Caller",
) {}
type Note = { readonly id: string; readonly text: string; readonly revision: number };
export class Notes extends Context.Service<Notes, Ref.Ref<ReadonlyMap<string, Note>>>()(
  "@miso-agent-stack/product/test/notes",
) {}
export class Changed extends refusal<Changed>()("Changed", {
  status: 409,
  code: "changed_since",
}) {}

const note = Schema.Struct({ id: Schema.String, text: Schema.String, revision: Schema.Int });
const id = Schema.String.check(Schema.isPattern(/^n_\d+$/));
const read = Effect.fn("read")(function* (id: string) {
  const found = (yield* Ref.get(yield* Notes)).get(id);
  return found ?? (yield* new NotFound({ message: "There is no such note.", next: "List them." }));
});

export const notes = product({
  name: "agent-notes",
  title: "Notes",
  version: "1.2.3",
  instructions: Effect.map(Caller, ({ name }) => `You work for ${name}.`),
  panel: panelPage("agent-notes", "Notes", "boot()"),
  item: (given) => {
    const asked = Schema.decodeUnknownOption(Schema.Struct({ note: id }))(given);
    return asked._tag === "Some" ? asked.value.note : undefined;
  },
  actions: [
    action({
      name: "read_note",
      path: "/notes/:note",
      description: "Read a note.",
      scope: "read",
      opensPanel: true,
      kit: { reference: ["note"] },
      input: { note: id },
      answer: note,
      errors: [NotFound],
      run: ({ note }) => Effect.map(read(note), (found) => reply(found, { writable: true })),
    }),
    action({
      name: "edit_note",
      path: "/notes/:note/edits",
      description: "Replace the text.",
      scope: "write",
      destructive: true,
      input: { note: id, revision: Schema.Int, text: Schema.String.check(Schema.isMaxLength(9)) },
      answer: note,
      errors: [NotFound, Changed],
      run: Effect.fn(function* ({ note, revision, text }) {
        const found = yield* read(note);
        if (found.revision !== revision)
          return yield* new Changed({ message: "Somebody changed it.", next: "Read it again." });
        const next = { ...found, text, revision: revision + 1 };
        yield* Ref.update(yield* Notes, (all) => new Map(all).set(note, next));
        return next;
      }),
    }),
    action({
      name: "view_note",
      description: "For the panel.",
      scope: "read",
      hidden: true,
      input: { note: id },
      answer: note,
      errors: [NotFound],
      run: ({ note }) => read(note),
    }),
    action({
      name: "picture",
      path: "/picture",
      description: "A picture.",
      scope: "read",
      input: {},
      answer: Schema.Struct({ width: Schema.Int }),
      errors: [],
      run: () =>
        Effect.succeed(
          reply(
            { width: 1 },
            {
              content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
              file: { type: "image/png", bytes: new Uint8Array([0, 0, 0]) },
              meta: { drawn: true },
            },
          ),
        ),
    }),
    action({
      name: "break",
      path: "/break",
      description: "Has a bug.",
      scope: "read",
      input: {},
      answer: note,
      errors: [],
      run: () => Effect.die(new Error("a secret detail")),
    }),
  ],
});

export const heard: object[] = [];
/** "Bearer read" may only read. */
export const by = (request: Request): Effect.Effect<Entered<Caller>, SignedOut> => {
  const key = request.headers.get("authorization")?.replace("Bearer ", "");
  if (!key)
    return Effect.fail(
      Object.assign(new SignedOut({ message: "Sign in." }), {
        headers: { "www-authenticate": 'Bearer resource_metadata="x"' },
      }),
    );
  return Effect.succeed({
    scopes: key === "read" ? ["read"] : ["read", "write"],
    services: Context.make(Caller, { name: key }),
    record: (done) =>
      Effect.sync(() => {
        heard.push({ ...done, ms: typeof done.ms });
      }),
  });
};
const door = { by: ({ request }: { request: Request }) => by(request) };
export const app: App<Notes> = httpApp({
  open: [
    route("GET", "/healthz", () => Effect.succeed(Response.json({ ok: true }))),
    openApiRoute(notes, {
      path: "/v1/openapi.json",
      title: "Notes",
      version: "1",
      server: "http://x/v1",
    }),
  ],
  routes: [
    mcpRoute(notes, door),
    ...actionRoutes(notes, { path: "/v1", ...door }),
    route("GET", "/live", () =>
      events(Stream.map(Stream.tick("20 millis"), () => ({ data: "a\nb" }))),
    ),
    route("POST", "/echo", (ask) => Effect.map(ask.text, (text) => new Response(text))),
    route("GET", "/files/*", (ask) => Effect.succeed(new Response(ask.params["*"] ?? ""))),
  ],
  headers: { "cache-control": "private, no-store" },
  maxBytes: 1_000,
});
export const stored = Ref.makeUnsafe<ReadonlyMap<string, Note>>(
  new Map(["n_1", "n_3"].map((id) => [id, { id, text: "One", revision: 1 }])),
);
