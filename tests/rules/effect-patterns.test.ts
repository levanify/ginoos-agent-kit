/** What compiles and is wrong in a product on Effect, and good code that looks like it, as the one command sees them. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { copyOf, type Folder, line, smallProduct } from "./small-product.ts";

const E = 'import { Effect } from "effect";\n';
const ID = 'import type { NoteId } from "../note.ts";\n';
const WORK = `${E}const work = Effect.fail("no" as const);\n`;
/** Of each kind, code that one rule refuses. */
const HABITS: Readonly<Record<string, readonly [kind: string, rule: string, code: string]>> = {
  "an expected error that becomes a crash": [
    "services",
    "kit(no-or-die)",
    `${WORK}export const x = work.pipe(Effect.orDie);`,
  ],
  "the same with another name for Effect": [
    "services",
    "kit(no-or-die)",
    'import { Effect as Fx } from "effect";\nexport const x = Fx.orDie(Fx.fail("no"));',
  ],
  "a function taken out of Effect": [
    "services",
    "kit(full-effect-names)",
    `${E}export const { orDie } = Effect;`,
  ],
  "a function taken by its text": [
    "services",
    "kit(full-effect-names)",
    `${E}export const x = Effect["orDie"];`,
  ],
  "a function imported from the module": [
    "services",
    "kit(full-effect-names)",
    'import { orDie } from "effect/Effect";\nexport const x = orDie;',
  ],
  "a cast to an ID": [
    "services",
    "typescript(no-unsafe-type-assertion)",
    `${ID}export const x = "x" as NoteId;`,
  ],
  "a cast to an ID by a detour": [
    "services",
    "typescript(no-unsafe-type-assertion)",
    `${ID}export const x: NoteId = "x" as never;`,
  ],
  "work that nobody stops": [
    "services",
    "kit(no-detached-work)",
    `${E}export const x = Effect.forkDetach(Effect.void);`,
  ],
  "a handler for every error": [
    "services",
    "kit(no-catch-all)",
    `${WORK}export const x = work.pipe(Effect.catch(() => Effect.void));`,
  ],
  "an error that is ignored without a word": [
    "services",
    "kit(no-catch-all)",
    `${WORK}export const x = Effect.ignore(work);`,
  ],
  "an error that is ignored beside something that is logged": [
    "services",
    "kit(no-catch-all)",
    `${WORK}export const x = [Effect.ignore(Effect.asVoid(work)), Effect.ignore(work, { log: true })];`,
  ],
  "a throw in a service": [
    "services",
    "kit(no-throw)",
    'export const x = () => { throw new Error("no"); };',
  ],
  "an error of its own thrown in a rule": [
    "rules",
    "kit(no-throw-in-rules)",
    'import { NoteTooLong } from "../note.ts";\nexport const x = () => { throw new NoteTooLong({ message: "" }); };',
  ],
  "a setting read in a service": [
    "services",
    "effecttsgo(process-env)",
    "export const x = process.env.PORT;",
  ],
  "an Effect that is run in a service": [
    "services",
    "kit(no-run)",
    `${E}export const x = () => Effect.runPromise(Effect.void);`,
  ],
  "a second bridge": [
    "services",
    "kit(imports)",
    'import { bridge } from "@miso-agent-stack/product/effect";\nexport const x = bridge;',
  ],
  "old code behind Effect.promise": [
    "services",
    "kit(no-effect-promise)",
    `${E}export const x = Effect.promise(() => Promise.resolve(1));`,
  ],
  "a Map of promises": [
    "services",
    "kit(no-promise-lock)",
    "export const x = new Map<string, Promise<void>>();",
  ],
  "a timer of its own": [
    "services",
    "effecttsgo(global-timers)",
    "export const x = () => setTimeout(() => {}, 10);",
  ],
  "JSON that becomes `any`": [
    "services",
    "kit(no-json-parse)",
    'import { Result } from "effect";\nexport const x = (text: string) => Result.try({ try: () => JSON.parse(text), catch: String });',
  ],
  "JSON that nobody checked": [
    "services",
    "kit(no-json-parse)",
    'export const x: unknown = JSON.parse("1");',
  ],
  "Zod again": [
    "services",
    "kit(imports)",
    'import { z } from "zod";\nexport const x = z.string();',
  ],
  "the MCP library again": [
    "actions",
    "kit(imports)",
    'export { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
  ],
  "an unstable part of Effect": [
    "services",
    "kit(imports)",
    'export type { SqlClient } from "effect/sql";',
  ],
  "HTTP of Effect in an edge": [
    "edge",
    "kit(imports)",
    'export type { HttpServerRequest } from "effect/http";',
  ],
  "the clock in a rule": ["rules", "kit(no-clock-in-rules)", "export const x = () => new Date();"],
  "Effect in a rule": ["rules", "kit(imports)", `${E}export const x = Effect.void;`],
  "files in a rule": [
    "rules",
    "kit(imports)",
    'import { readFileSync } from "node:fs";\nexport const x = readFileSync;',
  ],
};
const FINE: Readonly<Record<string, readonly [kind: string, code: string]>> = {
  "words about old habits": [
    "services",
    '// Never throw new Error, process.env or Effect.orDie.\nexport const x = "Effect.orDie(work); throw new Error()";\nexport const y = `setTimeout(() => {}) and JSON.parse`;\nexport const z = /Effect\\.orDie\\(["\']/;',
  ],
  "a bug that is said": [
    "services",
    `${E}export const x = Effect.die(new Error("This cannot be."));`,
  ],
  "a clean-up whose error is logged": [
    "services",
    `${WORK}export const x = work.pipe(Effect.ignore({ log: true }));`,
  ],
  "the same around a call with calls inside": [
    "services",
    `${E}export const x = (db: { run: (of: string) => typeof Effect.void }) => Effect.addFinalizer(() => Effect.ignore(db.run(String(1)), { log: true }));`,
  ],
  "an error handled by name": [
    "services",
    `${E}import type { NoteNotFound } from "../note.ts";\nexport const x = (work: Effect.Effect<void, NoteNotFound>) => work.pipe(Effect.catchTag("NoteNotFound", () => Effect.void));`,
  ],
  "a name that is exported as another": [
    "services",
    'export type { NoteId as Id } from "../note.ts";\nexport const x = ["a"] as const;',
  ],
  "a date from a text in a rule": [
    "rules",
    "export const x = (iso: string) => new Date(iso).getTime();",
  ],
  "a bug in a rule": ["rules", 'export const x = () => { throw new Error("This cannot be."); };'],
  "the store of a page in its test": [
    "pages",
    'import * as AtomRegistry from "effect/reactivity/AtomRegistry";\nexport const page = AtomRegistry.make();',
  ],
};
const fileOf = (kind: string, at: number) => `src/${kind}/habit-${at}.ts`;
const fineOf = (kind: string, at: number) =>
  `src/${kind}/fine-${at}${kind === "pages" ? ".test" : ""}.ts`;

let main: Folder;
let found: readonly string[];
before(async () => {
  main = await smallProduct();
  using product = copyOf(main);
  // All at once, because the linter needs a few seconds for each start.
  const all = [
    ...Object.values(HABITS).map(([kind, , code], at) => ({ kind, path: fileOf(kind, at), code })),
    ...Object.values(FINE).map(([kind, code], at) => ({ kind, path: fineOf(kind, at), code })),
  ];
  for (const { path, code } of all) product.write(path, `${code}\n`);
  for (const kind of new Set(all.map((each) => each.kind)))
    line(product, { path: `src/${kind}/`, kind, holds: "code of one kind" });
  await product.standard("--write");
  found = await product.lint();
});
after(() => main[Symbol.dispose]());

for (const [at, [name, [kind, rule]]] of Object.entries(HABITS).entries())
  test(`refuses ${name}`, () => {
    const says = found.filter((each) => each.startsWith(`${fileOf(kind, at)} `));
    assert.ok(says.includes(`${fileOf(kind, at)} ${rule}`), says.join("\n") || "nothing was found");
  });
for (const [at, [name, [kind]]] of Object.entries(FINE).entries())
  test(`accepts ${name}`, () => {
    assert.deepEqual(
      found.filter((each) => each.startsWith(`${fineOf(kind, at)} `)),
      [],
    );
  });
