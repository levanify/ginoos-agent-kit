# @miso-agent-stack/product

What a product needs to be part of Miso Agent Stack. [What a product tells Kit](../../docs/product-contract.md)
explains the contract itself.

| Entry | Holds | Runs in |
| --- | --- | --- |
| `.` | the types of the contract | everywhere |
| `./check` | `checkContract`, `checkTools`: does Kit still work with the tools, and are they as released | Node |
| `./panel`, `./page` | what a panel needs in any chat | a browser, everywhere |
| `./bridge` | types for the script of a `panelPage`: the names that it finds in its page | `types` in a tsconfig.json |
| `./testing` | `showPanel`: a stand-in for the chat app | Node |
| `./effect` | actions, errors, edges, schemas, lanes, settings, bridge | Node, Bun, Workers |
| `./effect/schema` | only the schemas below, `explain`, `problemText`, `inputJsonSchema`, for a page or a worker | everywhere |
| `./effect/node` | `serve`, `serveStdio`, `runProduct`, `files`, `textFile`, `secretIn` | Node |
| `./effect/web-server` | `serveWeb`, `webServer`, `CannotListen` | Node |
| `./effect/outbound` | `sendPublic`, `publicLookup`, `isPublicAddress`, `AddressRefused`, `NoAnswer` | Node |
| `./effect/testing` | `contractCases`, `callTool`, `callRoute`, `listTools`, `askMcp` | any test runner |

The entries under `./effect` need `effect` and `@effect/platform-node` 4.2.3, exactly. The others need nothing.

## Errors

```ts
import { NotFound, refusal } from "@miso-agent-stack/product/effect";

// Ready: Invalid 400, SignedOut 401, NotAllowed 403, NotFound 404, Conflict 409, TooLarge 413, TooMany 429, Unavailable 503.
return yield* new NotFound({ message: "There is no such note.", next: "Call list_notes." });

// Of your own. Keep the codes that you have released. `fields` become part of the error.
export class RevisionChanged extends refusal<RevisionChanged>()("RevisionChanged", {
  status: 409, code: "revision_changed", fields: { current: Schema.Int },
}) {}
```

Every one has `_tag`, `status`, `code`, `message`, `next?` and is an `Error`. An edge says `message` and then `next`. Everything
else that fails is a defect: it is logged, and outside gets `refusals.broken` (500). That one never says that nothing was changed, because the change
may be saved by then. Over MCP a write also has `_meta.kit.unconfirmed`. If your product has words or a `tool` of
its own, hand on the action: `refusedTool(refusal, action)`. The answer has a short reference, and the log has the same one (`reference`). With
words of your own, write `{reference}` where it belongs: `"That did not work. Quote {reference} when you ask about it."`
`yield* respond(Response.redirect(url, 303))` ends a request with any answer.

## Actions

```ts
import { action, reply, uuid } from "@miso-agent-stack/product/effect";

export const readNote = action({
  name: "read_note",
  path: "/notes/:note",            // below the prefix of the routes; left out: no HTTP route
  description: "Read one note.",
  scope: "read",                   // read → GET, write → POST, unless `method` says otherwise
  opensPanel: true,
  kit: { reference: ["note"] },    // `_meta.kit` without v and scope; false: Kit does not offer it
  input: { note: uuid.annotate({ description: "The ID of the note" }) },
  answer: Note,                    // `undescribed` until it has a schema; those are counted
  errors: [NotFound],              // every refusal it can give; the compiler refuses others
  run: Effect.fn("readNote")(function* ({ note }) {
    const caller = yield* Caller;  // from Agent Access
    const notes = yield* Notes;    // a service of the product
    return reply(yield* notes.read(caller.organization, note), { writable: true });
  }),
});
```

More fields: `title`, `method`, `maxBytes` (of the body over HTTP), `tool: false` (HTTP only), `destructive`, `idempotent`, `hidden` (only panel and page; models do not see
it), `announced: true` (the tool shows its `outputSchema`; this changes the released shape).
`errors` needs no mention of wrong input, a missing scope, `Unavailable`, `DatabaseErrors`, and any other error with `readonly anywhere = true`.
`run` gives the data, or `reply(data, extras)`. Extras: `items` (for Kit's home), `writable`, `meta` (more `_meta`), `content` (text, picture
or link parts instead of the data as JSON), `structured` (another `structuredContent`, or `false`), `file` (`{ type, bytes, headers? }`, what HTTP
sends instead of JSON), `item` (the ID for the reports).

`input` is a record of fields, or a schema of its own. Unknown fields are refused in every door, and the text names them.
`yield* newId` is a new UUID. A test gives its own: `Effect.provideService(effect, Ids, Effect.succeed("…"))`.

## Schemas that say the same as Zod did

Use these, because tool shapes are released and people read the refusals. All are tried against Zod with thousands of inputs.

| Zod | Here |
| --- | --- |
| `z.string().min(1).max(9)` | `Schema.String.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(9))` |
| `z.string().trim()` | `trimmed` |
| `z.number()`, `z.int()` | `Schema.Finite` (never `Schema.Number`), `int` |
| `z.string().startsWith("/")` | `Schema.String.check(startsWith("/"))` |
| `z.uuid() z.email() z.url() z.iso.date() z.iso.datetime()` | `uuid email url isoDate isoDateTime` (`isoDateTimeOffset`, `urlOf(/^https$/)`) |
| `.default(5)` | `int.pipe(withDefault(5))` |
| `.optional()`, `.nullable()` | `Schema.optional(x)`, `Schema.NullOr(x)` |
| `.describe("…")` | `.annotate({ description: "…" })` |
| `z.strictObject({…})`, without fields | `Schema.Struct({…})`, `nothing` (never `Schema.Struct({})`) |
| `z.object`, `z.looseObject` | `dropping({…})`, `keeping({…})` |
| `z.record(k, v)`, `z.discriminatedUnion("kind", […])` | `record(k, v)`, `oneOf("kind", […])` |

To decode somewhere else: `Schema.decodeUnknownEffect(schema, reading)`; `problemText(explain(error))` has the words of `z.prettifyError`;
`inputJsonSchema(schema, { side?, reused? })` prints it.

## The product and its doors

```ts
import { actionRoutes, httpApp, mcpRoute, openApiRoute, product, route, sameOrigin, within } from "@miso-agent-stack/product/effect";

export const notes = product({
  name: "agent-notes", title: "Notes", version, instructions: "…",
  panel: panelPage("agent-notes", "Notes", script),   // from @miso-agent-stack/product/page
  actions: [readNote, editNote],
  item: (given, data) => …,                           // the ID that a call was about, never a text of a person
});

const agents = { by: (ask: Ask) => enterAgent(ask.request) };       // Effect<Entered<Caller>, Refusal | Respond, People>
export const app = httpApp({
  open: [route("GET", "/healthz", () => Effect.succeed(Response.json({ ok: true })))],   // before all checks
  before: (ask) => …,                                 // Effect<Response | null>: sign-in pages, origin check
  routes: [
    mcpRoute(notes, agents),                          // POST /mcp
    ...actionRoutes(notes, { path: "/v1", ...agents }),
    ...within("/api", (ask) => Effect.map(enterPerson(ask.request), ({ services }) => services), pages),
    route("GET", "/files/:file", (ask) => …),
  ],
  headers: { "cache-control": "private, no-store" },  // on all but `open`, where an answer has none
  maxBytes: 256 * 1024,                               // of a body; each route can have its own, as its last parameter
  refusals: notes.refusals,
});
```

- `title` and `instructions` can be effects that ask who calls (Brain). `resources: { list, read, templates }`, `prompts: { list, get }`, `methods` and
  `capabilities` add to MCP.
- `offers(action, scopes)` says who sees a tool; `allows(action, scopes)` who may call it. Left out: the scope decides. `offers` may fail with a refusal: then
  the whole list is that error.
- `tool(made, action)` and `result(made, reply, action)` have the last word on a tool and on a result: a prefix, `$schema`, `execution`.
- `refusals` has your released words, all optional: `invalid(problems)`, `scope(action)`, `tooLarge`, `notJson`, `broken`, `unknownTool(name)`,
  `json(refusal)` for the body over HTTP, `tool(refusal, action)` for the result over MCP. Left out: `{ error: { code, message } }` and
  `Refused (code): message` with `_meta.kit.refused = "request"` at 400 and 409.
- `actionRoutes({ given: (ask, action) => … })` chooses what was asked, without the fields of the path. Left out: the query of a GET, else the
  body. For a query with numbers and lists as JSON: `action.method === "GET" ? Effect.succeed(typedQuery(ask.query, action)) : ask.json`.
- A route that is no action (an upload, a download) is reported with `recorded(notes, entered, { action: "upload", item, trace: traceOf(ask.request) }, work)`.
- `outcomeOf(status, action)` in `product` says what Agent Access hears of a refusal: left out, `failed` from 500 on, else `refused`. Some products say
  `denied` for 403, or `unconfirmed` for a write that broke off. `yield* isAbout(id)` in `run` names the item as soon as it is known, so the report has it also when
  the call then fails.
- `panel` can be a page of your own: `{ resource, contents }`. It is listed for those who find a tool that opens it.
- `openApiRoute(notes, { path, title, version, server, operation?, document? })`; `describe(notes, …)` gives the document itself.
- `refused: {}` in `openApiRoute` says in the document what a refusal looks like, with the codes of each action. `also: ["signed_out"]` adds those that come
  before an action, `body: (codes) => schema` is for a product with its own `refusals.json`. Left out, the document is as before. New products say it.
- An `Ask` has `request url params query header() cookie() peer`, and the effects `text json bytes form`. `params["*"]` is the rest of a path.
- `cookie(name, value, options)` is safe by default. `streamed(stream, init)` answers with bytes. `events(stream, { beat: "20 seconds" })` answers with
  server-sent events; they stop when who listens leaves or the server stops. They begin with a comment, because Node sends no headers before the first
  byte. `streamed` cannot do that: on Node its headers come with its first bytes.
- The body is held to `maxBytes`, also of a route in `open`. One that does not say how long it is, is counted while it is read, so after `before` and `by`. For an upload as a stream give the route `{ maxBytes: Infinity }` and
  read `ask.request.body`.

**Agent Access** gives `Entered<S> = { scopes, services: Context<S>, record?(done): Effect<void> }`. Every agent call is recorded once: action, outcome (`ok`,
`refused`, `failed`), item, ms, trace. What the panel reads by itself (`hidden` and `read`) is not.

## Start and stop

```ts
import { runProduct, serve, serveStdio } from "@miso-agent-stack/product/effect/node";

runProduct(
  Effect.gen(function* () {
    const { port } = yield* serve(app, { port: 4700, host: "0.0.0.0" });
    yield* Console.log(`Notes is at http://localhost:${port}`);
  }),
  MainLive,           // the layer with everything the app needs
);
runProduct(serveStdio(notes, { by }), MainLive, { ends: true });   // MCP over standard input
files({ "/page.js": new URL("../public/page.ts", import.meta.url) });  // routes for `open`; textFile(url) is one text
```

SIGINT and SIGTERM: takes nothing new, ends event streams, finishes what was asked (5 s, then `503`), then closes the layers (reports, database), at most 8 s, exit
code 0. If it takes longer, it is cut off with exit code 1, and the log names what was still closing: give your own ends a name, as in
`Effect.addFinalizer(() => closing("the browser", stopBrowser))`. `serve(app, { port, lastAnswers: "20 seconds" })` and
`runProduct(main, layer, { longestStop: "25 seconds" })` change both, for a host that waits longer. Workers, Bun and tests: `const handle = yield* webHandler(app)` is `(request: Request, peer?) => Promise<Response>`.

`serve` refuses what cannot be a web `Request`, before a route or a hook sees it: `CONNECT` and `TRACE` with 405, and a path or a `Host` that is no
address with 400, in the form of `refusals`, with the `headers` of the app and without its `after`. A path with `\`, or with dots written as `%2e`, is none
either: a proxy in front can miss where it leads. Plain `/../` is worked out. Nothing of it is logged. A wish for another protocol (`Upgrade`) is answered as
an ordinary request. An idle connection stays open for 250 s, longer than load balancers keep one, or they answer `502` now and then. At the end
it closes at once.

Give the services to `runProduct`, or say `Effect.provide(Effect.scoped(main), services)`. `Effect.provide(main, services)` around `serve` closes the
database while the server still answers its last calls. Services that need the settings: `Layer.unwrap(Effect.map(readSettings(), (settings) => …))`.

When a body breaks off, the error of Effect holds the whole address, in `request.url` and in `stack`. If an address of yours has a secret in it, such as an
invitation or a webhook, do not log that error yourself.

**The log** says of a defect which action or route it was, the trace, the names and codes of the errors, and where in the code. Not the message: libraries repeat
in it what a person wrote. A product that logs the whole error asks for it: `runProduct(main, layer, { logs: "whole" })`, and without
`runProduct` `Layer.succeed(Logs, "whole")` among the layers. In a call from Miso Agent Stack every line of the log has its number as `trace`, also your own
lines, and a job that the call stored has it as `call` (`JOBS_CALL_STEP` in docs/database.md). A start that fails says everything, such as which settings are wrong.

### A product that answers every request itself

```ts
import { serveWeb } from "@miso-agent-stack/product/effect/web-server";
const { port } = yield* serveWeb(handle, { port: 8787, scheme: "https:", trustProxy: true });
```

`handle` takes a `Request` and gives an Effect with the `Response`. Where `serve` is for an `App`, this one has no routes, no limits
on size and no words of its own, apart from `400` for an address that no browser would send and `500` when `handle` fails, which
is in the log without the address. It listens on every network, and until the scope closes; `lastAnswers` (5 s) is how long it then waits.

- **The address** is `scheme` and the `Host` header. `x-forwarded-for` holds one address that the server vouches for. With `trustProxy`
  it believes `X-Forwarded-Proto` and the last `X-Forwarded-For`, so set it only behind a proxy that writes them.
- **Time.** A request may take 5 minutes to arrive, or `longestRequest`. An idle connection stays open as long as with `serve`.
- **Who leaves** ends `request.signal`, and the work goes on. A body that nobody reads is not read on after the answer.

`webServer(handle, options, run)` gives the same as a `Server` of Node that does not listen yet.

## Pages that the server draws

With `"jsx": "react-jsx", "jsxImportSource": "@miso-agent-stack/product/html"` in tsconfig.json, `<p title={title}>{text}</p>` is markup right away, and
`String(page)` is what to send. Every text and attribute is escaped. A promise, a function or an unknown object in a page is an error. Only `raw`
puts in markup, styles and scripts, so never give it anything from outside. An address with `javascript:` is left out, and `onclick` and the like and
`srcdoc` are errors: `import { type Child, raw } from "@miso-agent-stack/product/html/jsx-runtime"`. The names are
those of HTML (`class`, `for`). It needs no Effect, and the DOM lib for its types. vitest keeps translated files: after changing `jsxImportSource`, run
`npx vitest --clearCache` once.

## Settings, lanes, bridge

```ts
export const readSettings = settings({                 // the only file that reads the environment
  port: Config.Port("PORT").pipe(Config.withDefault(4700)),
  ownerKey: Config.option(Config.Redacted("OWNER_KEY")),
});
const { port } = yield* readSettings();                // or readSettings(env); SettingsWrong names every wrong one
// On somebody's own computer it starts without a key of theirs. `secretIn` is from ./effect/node, and makes it once.
const key = isOnThisComputer(host) ? secretIn(join(folder, "owner-key")) : undefined;

const lanes = makeLanes<string>();                     // one change at a time for one key, in this process
yield* lanes.in(noteId, change);                       // inAll(keys, change) for several. Never enter a lane inside itself

const { run, close } = bridge(MainLive, { rejects });  // for public functions that must go on giving promises
export const readNote = (id: string) => run(notes.read(id));   // rejects with the same error object
```

One bridge for a program, never one for a request. `rejects(error)` turns an error into the class that callers know, if that is another one.
`close()` takes nothing new, waits for every `run` and every request of a `webHandler` that began, until its answer is read, and then closes the layer. A
`run` after it rejects with an `Error`. What takes longer than `longestClose` (8 s) is stopped and rejects too, and the layer has what is left of that time, at
least 2 s. What cannot be stopped is left behind, and the log says so. A request that was let in and is cut hears `503` `stopped`, "It may have been saved"; over
MCP that is an answer with its ID, if the message was read by then. One that comes after `close` hears `503` `closed`, "Try again soon". The log names each
cut one and the first late one by method and route. **One change belongs into one `run`**: `close` can come between two of them. What was
started with `runtime.runFork` is not waited for: end it before. A program that never calls `close()` ends when it is done: the timers of loops that the layer
started do not keep it alive, and every `run` does until it ends. A loop that has work in its hands must keep the program alive itself.

## Programs of others

```ts
import { startProgram } from "@miso-agent-stack/product/programs";

const { child, kill } = startProgram("claude", ["-p"]);
```

`child` is as from `spawn`, with a pipe for each of its three streams and without a shell. `kill` ends it and all that it started. So
does the end of your program, whatever ended it: Ctrl-C, `SIGTERM`, a closed terminal or `kill -9`. On Windows, which has no groups of
processes, only `kill` and a usual end do that, and only for the program itself.

## Requests to addresses that users give

```ts
import { sendPublic } from "@miso-agent-stack/product/effect/outbound";
const answer = yield* sendPublic(new Request(address, { signal: AbortSignal.timeout(10_000) }));
```

A server often stands beside systems that only it can reach, such as a database or the service of a cloud that gives out
keys. `sendPublic` goes only to addresses on the internet, with GET and https, and checks the address that it connects to.
Anything else fails with `AddressRefused`, and its message is for the one who gave the address. What went wrong on the way
is `NoAnswer` with its `cause`. A redirect comes back as it is: send a new request to where it points. The signal also ends
the reading of the body, and how much of it you read is your limit to set.

For other requests there are the two parts it is made of: `isPublicAddress`, and `publicLookup` as the `lookup` of
`http.request` and `https.request`. Node does not look up a host that is already an IP address, so check that one yourself.

## Tests

```ts
import { contractCases, listTools } from "@miso-agent-stack/product/effect/testing";

for (const { name, run } of contractCases(notes, { handle, headers: { authorization } }, {
  read_note: { input: { note: id }, gives: { text: "One" }, refused: { NotFound: { note: other } } },
  edit_note: { input: () => ({ … }), refused: { RevisionChanged: { … }, NotFound: "Same path as read_note" } },
})) test(name, run);
```

For each action: works in both doors with the same answer, as its schema says; an unknown field is refused by name; each error in `errors` has its status and
code; with `kit.retry: "key"` a repeat gives the first answer. The compiler asks for an example for every action, or a text why it has none.

`checkTools(file, tools)` from `@miso-agent-stack/product/check` prints each difference to the tool list of the old code. Write that file **before** you change
anything (`UPDATE_CONTRACT=1`), and keep `checkContract` as it is. Same shape: nothing printed.

## Good to know

- **Own MCP part.** Effect's `McpServer` (4.2.3) refuses every client before 2026-07-28 that has no session, and Miso Agent Stack is one; it also drops `title` and
  `execution`, adds `annotations`, wants pictures as bytes, and needs 2.4 ms for a call instead of 0.3. So this package has a small stateless one: versions
  2024-10-07 to 2025-11-25 and 2026-07-28, HTTP and standard input. It is tried with `@modelcontextprotocol/client` 2.6.0 and `sdk` 1.32.3. It answers
  in JSON, never as an event stream; clients must accept both.
- **No WebSocket.** Only Office has them, on Bun: keep `Bun.serve` there, and give it `webHandler(app)` for the rest.
- A handler goes on when who asked leaves, so a write is never half done. What only reads for long can stop then: `Effect.interruptible(work)`.
- A path is only itself: `/Healthz`, `/healthz/` and `/healthz;x` are other paths. Parameters arrive decoded.
- `404` for an unknown path is the text `404 Not Found`; `missing` in `httpApp` changes it.
