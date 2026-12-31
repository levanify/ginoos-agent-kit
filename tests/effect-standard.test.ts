/** The rules for products on Effect: each one names its mistake, and no known way around works. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { copyOf, type Folder, type Line, MAP, smallProduct } from "./small-product.ts";

let main: Awaited<ReturnType<typeof smallProduct>>;
before(async () => {
  main = await smallProduct();
});
after(() => main[Symbol.asyncDispose]());

type Change = (product: Folder) => void;
type Settings = {
  map?: Line[];
  old?: string[];
  wrongImports?: string[];
  places?: string;
  ownEdge?: string | string[];
};
const settings = (product: Folder, by: (now: Settings) => Settings) =>
  product.edit("standard.json", (text) => JSON.stringify(by(JSON.parse(text))));
const line = (product: Folder, one: Line) =>
  settings(product, (now) => ({ ...now, map: [...(now.map ?? []), one] }));
const add =
  (path: string, code: string): Change =>
  ({ edit }) =>
    edit(path, (text) => `${text}\n${code}\n`);
const notes = "src/notes.ts";
const work = "const work = Effect.fail('no' as const);\n";
/** Two edge files that use HTTP of Effect themselves. */
const edges: Change = (product) => {
  for (const path of ["src/http.ts", "src/more.ts"]) {
    product.write(path, 'export type { HttpServerRequest } from "effect/http";\n');
    line(product, { path, kind: "edge", holds: "answers over HTTP" });
  }
};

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
const PLACES: Record<string, [RegExp, Change]> = {
  "a file without a line": [
    /src\/new\.ts\s+This file fits no line of the map/,
    ({ write }) => write("src/new.ts", "export const x = 1;\n"),
  ],
  "a rule that uses a service": [
    /rules cannot use src\/notes\.ts, which is services\. This is a rule/,
    add("src/rules.ts", 'export type { Notes } from "./notes.ts";'),
  ],
  "a page that uses a service": [
    /pages cannot use src\/notes\.ts/,
    add("public/state.ts", 'export const x = () => import("../src/notes.ts");'),
  ],
  "a page that runs a service in a worker": [
    /pages cannot use src\/notes\.ts/,
    add(
      "public/state.ts",
      'export const x = () => new Worker(new URL("../src/notes.ts", import.meta.url));',
    ),
  ],
  "a page that gets a service through the package": [
    /pages cannot use src\/notes\.ts/,
    (product) => {
      product.write("src/index.ts", 'export * from "./notes.ts";\n');
      line(product, { path: "src/index.ts", kind: "index", holds: "what others import" });
      product.edit("package.json", (text) =>
        text.replace('"type":"module"', '"type":"module","exports":{".":"./src/index.ts"}'),
      );
      add("public/state.ts", 'export type { Notes } from "agent-notes";')(product);
    },
  ],
  "code in an index file": [
    /has only lines such as/,
    (product) => {
      product.write("src/index.ts", "export const x = 1;\n");
      line(product, { path: "src/index.ts", kind: "index", holds: "what others import" });
    },
  ],
  "a service that uses an action": [
    /services cannot use src\/actions\.ts/,
    add(notes, 'export type { appendToNote } from "./actions.ts";'),
  ],
  "a product that uses a test": [
    /nothing that ships may use it/,
    add(notes, 'export * from "../tests/time.test.ts";'),
  ],
  "a product that uses a helper of tests": [
    /nothing that ships may use it/,
    (product) => {
      product.write("src/notes.testing.ts", "export const x = 1;\n");
      add(notes, 'export { x } from "./notes.testing.ts";')(product);
    },
  ],
  "a page that uses the bridge of the server": [
    /src\/promises\.ts puts everything together/,
    add("public/state.ts", 'export type { openNotes } from "../src/promises.ts";'),
  ],
  "a service that uses the bridge": [
    /puts everything together/,
    add(notes, 'export * from "./promises.ts";'),
  ],
  "a second runtime file": [
    /has `runtime` already, in src\/promises\.ts/,
    (product) => {
      product.write("src/more.ts", "export const x = 1;\n");
      line(product, { path: "src/more.ts", kind: "runtime", holds: "one more bridge" });
    },
  ],
  "a folder of runtime files": [
    /is the kind of one file/,
    (product) => {
      product.write("src/more/x.ts", "export const x = 1;\n");
      line(product, { path: "src/more/", kind: "runtime", holds: "one more bridge" });
    },
  ],
  "a kind that does not exist": [
    /Give the line a kind/,
    (product) => line(product, { path: "scripts/x/", kind: "misc", holds: "all sorts of things" }),
  ],
  "a line for nothing": [
    /Nothing is there/,
    (product) => line(product, { path: "src/gone.ts", kind: "rules", holds: "what is gone" }),
  ],
  "a table that differs from the map": [
    /differs from the map/,
    ({ edit }) => edit("AGENTS.md", (text) => text.replace("how a note changes", "anything")),
  ],
  "an edge that uses HTTP of Effect by itself": [/only the shared packages use it/, edges],
};
/** Without the product package, as one repository has to be. */
const alone: Change = (product) => {
  edges(product);
  settings(product, (now) => ({ ...now, ownEdge: "src/http.ts" }));
};
const WAYS_AROUND: Record<string, [RegExp, Change]> = {
  "HTTP of Effect in a second file": [/src\/more\.ts:1\s+effect\/http is unstable/, alone],
  "two files with an edge of their own": [
    /A second file is not allowed/,
    (product) => {
      edges(product);
      settings(product, (now) => ({ ...now, ownEdge: ["src/http.ts", "src/more.ts"] }));
    },
  ],
  "an edge of its own beside the product package": [
    /Remove `ownEdge`/,
    (product) => {
      alone(product);
      product.edit("package.json", (text) =>
        text.replace('"dependencies":{', '"dependencies":{"@agent-kit/product":"file:x.tgz",'),
      );
    },
  ],
  "SQL in the edge of its own": [
    /src\/http\.ts:3\s+effect\/sql is unstable/,
    (product) => {
      alone(product);
      add("src/http.ts", 'export type { SqlClient } from "effect/sql";')(product);
    },
  ],
  "no map any more": [
    /Put the map back/,
    (product) => settings(product, ({ map: _, ...rest }) => rest),
  ],
  "a service that is called a script": [
    /Its kind was `services`, and `script` has fewer rules/,
    (product) =>
      settings(product, (now) => ({
        ...now,
        map: MAP.map((one) => (one.path === notes ? { ...one, kind: "script" } : one)),
      })),
  ],
  "a folder that is old again": [
    /`old` only gets shorter/,
    (product) => settings(product, (now) => ({ ...now, old: [notes] })),
  ],
  "one more wrong import": [
    /`wrongImports` only gets shorter/,
    (product) => {
      add("src/rules.ts", 'export type { Notes } from "./notes.ts";')(product);
      const wrongImports = ["src/rules.ts -> src/notes.ts"];
      settings(product, (now) => ({ ...now, wrongImports }));
    },
  ],
  "a checker of its own": [
    /Use the shared rules about imports, as before/,
    (product) => settings(product, (now) => ({ ...now, places: "scripts/standard.mjs" })),
  ],
  "a checker that nobody runs": [
    /Let `check` run it/,
    (product) => {
      product.write("scripts/places.mjs", "export const places = [];\n");
      settings(product, (now) => ({ ...now, places: "scripts/places.mjs" }));
    },
  ],
  "an exception from the map": [
    /There is no exception from "map"/,
    ({ edit }) => {
      const exception = { rule: "map", path: "src/x.ts", reason: "Later", until: "2099-01-01" };
      edit("standard.json", (text) =>
        JSON.stringify({ ...JSON.parse(text), exceptions: [exception] }),
      );
    },
  ],
  "a rule of Effect that is off": [
    /Let it extend `effect\.json` at the root/,
    ({ edit }) =>
      edit("effect.json", (text) =>
        text.replace('"floatingEffect": "error"', '"floatingEffect": "warning"'),
      ),
  ],
  "a rule that is off for one folder": [
    /Let it extend `effect\.json` at the root/,
    ({ edit }) => {
      const off = {
        include: ["src/**/*"],
        options: { diagnosticSeverity: { floatingEffect: "off" } },
      };
      edit("effect.json", (text) =>
        text.replace('"overrides": [', `"overrides": [${JSON.stringify(off)},`),
      );
    },
  ],
  "errors that do not fail the check": [
    /Let it extend `effect\.json` at the root/,
    ({ edit }) =>
      edit("effect.json", (text) =>
        text.replace('"overrides"', '"ignoreEffectErrorsInTscExitCode": true, "overrides"'),
      ),
  ],
  "plugins of its own": [
    /Let it extend `effect\.json` at the root/,
    ({ edit }) =>
      edit("tsconfig.json", (text) =>
        text.replace('"compilerOptions":{', '"compilerOptions":{"plugins":[],'),
      ),
  ],
  "the plain compiler": [
    /Let `typecheck` run `effect-tsgo tsc`/,
    ({ edit }) => edit("package.json", (text) => text.replace("effect-tsgo tsc", "tsc")),
  ],
  "the plain compiler beside the right one": [
    /Let `typecheck` run `effect-tsgo tsc`/,
    ({ edit }) =>
      edit("package.json", (text) =>
        text.replace("effect-tsgo tsc -p .", "effect-tsgo --version && tsc -p ."),
      ),
  ],
  "another version of Effect": [
    /Use effect 4\.2\.3, without a range/,
    ({ edit }) =>
      edit("package.json", (text) => text.replace('"effect":"4.2.3"', '"effect":"^4.2.3"')),
  ],
};
const FINE: Record<string, Change> = {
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

describe("The standard for Effect", { concurrency: 6 }, () => {
  const judged = async (change: Change, ...more: string[]) => {
    await using product = copyOf(main);
    change(product);
    return await product.standard(...more);
  };
  for (const [name, [expected, change]] of Object.entries({ ...HABITS, ...PLACES, ...WAYS_AROUND }))
    test(`refuses ${name}`, async () => {
      const { passed, says } = await judged(change);
      assert.match(says, expected);
      assert.equal(passed, false);
    });
  for (const [name, change] of Object.entries(FINE))
    test(`accepts ${name}`, async () => {
      const { passed, says } = await judged(change, "--write");
      assert.ok(passed, says);
    });
  test("allows the one edge file that a repository without the product package names", async () => {
    const { says } = await judged(alone, "--write");
    assert.doesNotMatch(says, /^\w+\s+src\/http\.ts/m);
  });
  test("plants a mistake for each rule, and sees code that the type check leaves out", async () => {
    const { says } = await judged(
      ({ edit }) =>
        edit("tsconfig.json", (text) => text.replace('"include":["src",', '"include":[')),
      "--prove",
    );
    assert.match(says, /proof\s+src\n\s+`pnpm run typecheck` does not notice an Effect that never/);
    assert.match(says, /does not notice a timer here/);
  });
  test("says when a check cannot run at all, and does not blame the code", async () => {
    const broken = '#!/bin/sh\necho "Error: Cannot find module effect-tsgo"\nexit 1\n';
    const { says } = await judged(
      ({ write }) => write("node_modules/.bin/effect-tsgo", broken),
      "--prove",
    );
    assert.match(says, /`pnpm run typecheck` ends before it looks at the code: .*effect-tsgo/);
    assert.doesNotMatch(says, /does not notice/);
  });
  test("writes the table and the settings of the type check from the map", async () => {
    await using product = copyOf(main);
    product.write("src/words.ts", "export const x = 1;\n");
    line(product, { path: "src/words.ts", kind: "rules", holds: "what words mean" });
    assert.match((await product.standard()).says, /AGENTS\.md/);
    const { passed, says } = await product.standard("--write");
    assert.ok(passed, says);
  });
  test("helps a repository that has no effect.json yet", async () => {
    await using product = copyOf(main);
    product.remove("effect.json");
    assert.match((await product.standard()).says, /Let it extend `effect\.json` at the root/);
    // The file is new, so git does not know it in this run.
    assert.match((await product.standard("--write")).says, /Add it to git: `git add effect\.json`/);
    const { passed, says } = await product.standard();
    assert.ok(passed, says);
  });
  test("leaves old code alone until it moves, and lets the list only shrink", async () => {
    await using product = copyOf(main);
    add(notes, "export const x = process.env.PORT;")(product);
    settings(product, (now) => ({ ...now, old: ["src/"] }));
    product.merge();
    await product.standard("--write");
    const before = await product.standard();
    assert.ok(before.passed, before.says);
    settings(product, (now) => ({ ...now, old: ["src/rules.ts"] }));
    assert.match((await product.standard("--write")).says, /Read it with `Config`/);
  });
});
