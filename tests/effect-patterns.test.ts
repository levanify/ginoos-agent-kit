/** The patterns that compile and are wrong in a product on Effect, and good code that looks like them. */
import { after, before, describe } from "node:test";
import { add, type Change, cases, line, notes, smallProduct, work } from "./small-product.ts";

let main: Awaited<ReturnType<typeof smallProduct>>;
before(async () => {
  main = await smallProduct();
});
after(() => main[Symbol.asyncDispose]());

const HABITS: Record<string, [RegExp, Change]> = {
  "an expected error that becomes a crash": [
    /notes\.ts:\d+\s+An expected error becomes a crash/,
    add(notes, `${work}export const x = work.pipe(Effect.orDie);`),
  ],
  "the same with another name for Effect": [
    /An expected error becomes a crash/,
    (product) => {
      product.write(
        "src/other.ts",
        "import { Effect as Fx } from 'effect';\nexport const x = Fx.orDie(Fx.fail('no'));\n",
      );
      line(product, { path: "src/other.ts", kind: "services", holds: "one more" });
    },
  ],
  "a function taken out of Effect": [
    /Write `Effect\.name` in full/,
    add(notes, "export const { orDie } = Effect;"),
  ],
  "a function taken by its text": [
    /Write `Effect\.name` in full/,
    add(notes, 'export const x = Effect["orDie"];'),
  ],
  "a function imported from the module": [
    /write `Effect\.name` in full/,
    add(notes, 'import { orDie } from "effect/Effect";\nexport const x = orDie;'),
  ],
  "a cast to an ID": [/A cast skips the check/, add(notes, 'export const x = "x" as NoteId;')],
  "a cast to an ID by a detour": [
    /A cast skips the check/,
    add(notes, 'export const x: NoteId = "x" as never;'),
  ],
  "work that nobody stops": [
    /Nobody stops this work/,
    add(notes, "export const x = Effect.forkDetach(Effect.void);"),
  ],
  "a handler for every error": [
    /This hides every error/,
    add(notes, `${work}export const x = work.pipe(Effect.catch(() => Effect.void));`),
  ],
  "an error that is ignored without a word": [
    /This hides every error/,
    add(notes, `${work}export const x = Effect.ignore(work);`),
  ],
  "an error that is ignored beside something that is logged": [
    /This hides every error/,
    add(
      notes,
      `${work}export const x = [Effect.ignore(Effect.asVoid(work)), Effect.ignore(work, { log: true })];`,
    ),
  ],
  "a throw in a service": [
    /Schema\.TaggedError/,
    add(notes, 'export const x = () => { throw new Error("no"); };'),
  ],
  "an error of its own thrown in a rule": [
    /A rule returns what can go wrong/,
    add("src/rules.ts", 'export const x = () => { throw new NoteTooLong({ message: "" }); };'),
  ],
  "a setting read in a service": [
    /Read it with `Config`/,
    add(notes, "export const x = process.env.PORT;"),
  ],
  "a setting read by a detour": [
    /Read it with `Config`/,
    add(notes, "export const { env } = process;"),
  ],
  "a setting read from the module": [
    /Read it with `Config`/,
    add(notes, 'import { env } from "node:process";\nexport const x = env;'),
  ],
  "an Effect that is run in a service": [
    /Return the Effect/,
    add(notes, "export const x = () => Effect.runPromise(Effect.void);"),
  ],
  "a second bridge": [
    /Only the file of kind `runtime` has a `bridge`/,
    add(notes, 'import { bridge } from "@agent-kit/product/effect";\nexport const x = bridge;'),
  ],
  "old code behind Effect.promise": [
    /A rejected promise becomes a crash/,
    add(notes, "export const x = Effect.promise(() => Promise.resolve(1));"),
  ],
  "a Map of promises": [
    /use the `lock` of a transaction or `makeLanes`/,
    add(notes, "export const x = new Map<string, Promise<void>>();"),
  ],
  "a timer of its own": [
    /Effect\.sleep/,
    add(notes, "export const x = () => setTimeout(() => {}, 10);"),
  ],
  "JSON that becomes `any`": [
    /Decode it/,
    add(
      notes,
      "export const x = (text: string) => Result.try({ try: () => JSON.parse(text), catch: String });",
    ),
  ],
  "JSON that nobody checked": [
    /Decode it/,
    add(notes, 'export const x: unknown = JSON.parse("1");'),
  ],
  "Zod again": [
    /Do not use zod/,
    add(notes, 'import { z } from "zod";\nexport const x = z.string();'),
  ],
  "the MCP library again": [
    /Do not use @modelcontextprotocol\/sdk/,
    add("src/actions.ts", 'export { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";'),
  ],
  "an old library among the dependencies": [
    /Remove hono/,
    ({ edit }) =>
      edit("package.json", (text) =>
        text.replace('"dependencies":{', '"dependencies":{"hono":"4.0.0",'),
      ),
  ],
  "an unstable part of Effect": [
    /only the shared packages use it/,
    add(notes, 'export type { SqlClient } from "effect/sql";'),
  ],
  "the clock in a rule": [
    /A rule has no clock/,
    add("src/rules.ts", "export const x = () => new Date();"),
  ],
  "Effect in a rule": [
    /A rule is a plain function without Effect/,
    add("src/rules.ts", 'import { Effect } from "effect";\nexport const x = Effect.void;'),
  ],
  "files in a rule": [
    /node:fs belongs in services in src\/notes\.ts/,
    add("src/rules.ts", 'import { readFileSync } from "node:fs";\nexport const x = readFileSync;'),
  ],
  "a comment that switches a rule off": [
    /Remove the comment that switches a rule/,
    add(notes, `// @effect-${"diagnostics"} globalDate:off`),
  ],
};
const FINE: Record<string, Change> = {
  "JSON.parse that says where the mistake is": add(
    notes,
    "export const x = (text: string) => Result.try({\n  try: (): unknown => JSON.parse(text),\n  catch: String,\n});",
  ),
  "words about old habits": add(
    notes,
    '// Never throw new Error, process.env or Effect.orDie.\nexport const x = "Effect.orDie(work); throw new Error()";\nexport const y = `setTimeout(() => {}) and JSON.parse`;\nexport const z = /Effect\\.orDie\\(["\']/;',
  ),
  "a bug that is said": add(notes, 'export const x = Effect.die(new Error("This cannot be."));'),
  "a clean-up whose error is logged": add(
    notes,
    `${work}export const x = work.pipe(Effect.ignore({ log: true }));`,
  ),
  "the same around a call with calls inside": add(
    notes,
    "export const x = (db: { run: (of: string) => typeof Effect.void }) => Effect.addFinalizer(() => Effect.ignore(db.run(String(1)), { log: true }));",
  ),
  "an error handled by name": add(
    notes,
    'export const x = Effect.catchTag("NoteNotFound", () => Effect.void);',
  ),
  "a name that is exported as another": add(
    notes,
    'export { type NoteId as Id } from "./note.ts";\nexport const x = ["a"] as const;',
  ),
  "a date from a text in a rule": add(
    "src/rules.ts",
    "export const x = (iso: string) => new Date(iso).getTime();",
  ),
  "a bug in a rule": add(
    "src/rules.ts",
    'export const x = () => { throw new Error("This cannot be."); };',
  ),
  "a type of a library that is made fit": add(
    notes,
    "export const x = [1] as unknown as { readonly length: 1 };",
  ),
  "a type that the bridge hands on from a data file": (product) => {
    add("src/promises.ts", 'export type * from "./note.ts";')(product);
    add("public/state.ts", 'export type { Note } from "../src/promises.ts";')(product);
    add("src/rules.ts", 'export type { NoteId } from "./promises.ts";')(product);
  },
  "a page that calls a client with promises": (product) => {
    product.write("src/client.ts", "export const asked = 1;\n");
    product.write("src/promises.ts", 'export { asked } from "./client.ts";\nexport const x = 1;\n');
    line(product, { path: "src/client.ts", kind: "client", holds: "calls the server" });
    add("public/state.ts", 'export { x } from "../src/promises.ts";')(product);
  },
  "an edge that reads a file of the page": (product) => {
    product.write(
      "src/http.ts",
      'export const x = new URL("../public/state.ts", import.meta.url);\n',
    );
    line(product, { path: "src/http.ts", kind: "edge", holds: "answers over HTTP" });
  },
  "a helper of tests beside the code": (product) =>
    product.write("src/notes.testing.ts", 'export * from "./notes.ts";\nprocess.env.X;\n'),
  "a script that uses everything": (product) =>
    product.write("scripts/x.ts", 'export * from "../src/notes.ts";\nprocess.env.X;\n'),
};

describe("The patterns for Effect", { concurrency: 6 }, () => {
  cases(() => main, HABITS, FINE);
});
