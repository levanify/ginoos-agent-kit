/** The map and the settings of products on Effect: each rule names its mistake, and no known way around works. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import {
  add,
  type Change,
  cases,
  copyOf,
  judged,
  line,
  MAP,
  notes,
  settings,
  smallProduct,
} from "./small-product.ts";

let main: Awaited<ReturnType<typeof smallProduct>>;
before(async () => {
  main = await smallProduct();
});
after(() => main[Symbol.asyncDispose]());

/** Two edge files that use HTTP of Effect themselves. */
const edges: Change = (product) => {
  for (const path of ["src/http.ts", "src/more.ts"]) {
    product.write(path, 'export type { HttpServerRequest } from "effect/http";\n');
    line(product, { path, kind: "edge", holds: "answers over HTTP" });
  }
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
describe("The standard for Effect", { concurrency: 6 }, () => {
  cases(() => main, { ...PLACES, ...WAYS_AROUND });
  test("allows the one edge file that a repository without the product package names", async () => {
    const { says } = await judged(main, alone, "--write");
    assert.doesNotMatch(says, /^\w+\s+src\/http\.ts/m);
  });
  test("plants a mistake for each rule, and sees code that the type check leaves out", async () => {
    const { says } = await judged(
      main,
      ({ edit }) =>
        edit("tsconfig.json", (text) => text.replace('"include":["src",', '"include":[')),
      "--prove",
    );
    assert.match(says, /proof\s+src\n\s+`pnpm run typecheck` does not notice an Effect that never/);
    assert.match(says, /does not notice a timer here/);
  });
  test("lets the test of a page make what the page uses", async () => {
    await using product = copyOf(main);
    const code =
      'import * as AtomRegistry from "effect/reactivity/AtomRegistry";\nexport const page = AtomRegistry.make();\n';
    product.write("public/state.test.ts", code);
    product.write("tests/page.test.ts", code);
    assert.deepEqual(await product.typecheck(), []);
  });
  test("does not plant an import that old code may have", async () => {
    await using product = copyOf(main);
    product.write("src/main.ts", "export const started = 1;\n");
    product.write("src/client.ts", "export const asked = 1;\n");
    settings(product, (now) => ({
      ...now,
      old: ["src/client.ts"],
      map: [
        { path: "src/main.ts", kind: "start", holds: "starts the program" },
        { path: "src/client.ts", kind: "client", holds: "asks the server" },
        ...(now.map ?? []),
      ],
    }));
    product.merge();
    await product.standard("--write");
    const { passed, says } = await product.standard("--prove");
    assert.ok(passed, says);
  });
  test("says when a check cannot run at all, and does not blame the code", async () => {
    const broken = '#!/bin/sh\necho "Error: Cannot find module effect-tsgo"\nexit 1\n';
    const { says } = await judged(
      main,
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

/** A hook that every prompt of an agent starts. It reads JSON, the environment and the clock by itself. */
const hook =
  (code = "", path = "src/hook.ts", kind = "client"): Change =>
  (product) => {
    product.write(
      path,
      `${code}\nexport class Lost extends Error {}\nexport const read = async () => JSON.parse(process.env.NOTE ?? "1") as unknown;\n`,
    );
    line(product, { path, kind, holds: "runs at every prompt" });
    settings(product, (now) => ({ ...now, plain: { [path]: "Effect takes too long to load" } }));
  };
const all =
  (...changes: Change[]): Change =>
  (product) => {
    for (const change of changes) change(product);
  };
/** Before it had a map, so that `plain` may begin. */
let without: Awaited<ReturnType<typeof smallProduct>>;
describe("Code that stays without Effect", () => {
  before(async () => {
    without = copyOf(main);
    settings(without, ({ map, ...others }) => others);
    without.merge();
    settings(without, (now) => ({ ...now, map: MAP }));
  });
  after(() => without[Symbol.asyncDispose]());
  cases(
    () => without,
    {
      "Effect itself": [
        /src\/hook\.ts:1\s+This file is in `plain`, and this line loads effect\. For types/,
        hook('import { Effect } from "effect";'),
      ],
      "Effect behind another file": [
        /src\/hook\.ts:1\s+.*loads @agent-kit\/product\/effect through src\/note\.ts/,
        hook('import { Note } from "./note.ts";'),
      ],
      "a type that still loads its file": [
        /loads @agent-kit\/product\/effect through src\/note\.ts/,
        hook('import { type Note } from "./note.ts";'),
      ],
      "Effect loaded later, to write with it here": [
        /this line loads effect\/Schema/,
        hook('export const later = () => import("effect/Schema");'),
      ],
      "an old library": [/this line loads zod/, hook('import { z } from "zod";')],
      "a service": [
        /src\/hook\.ts\s+Only files of kind `client` and `start` can be in `plain`/,
        hook("", "src/hook.ts", "services"),
      ],
      "no reason": [
        /src\/hook\.ts\s+Say in `plain` in one sentence why/,
        all(hook(), (product) =>
          settings(product, (now) => ({ ...now, plain: { "src/hook.ts": "" } })),
        ),
      ],
      "what is not there": [
        /src\/gone\.ts\s+Nothing is there any more\. Remove it from `plain`/,
        (product) =>
          settings(product, (now) => ({ ...now, plain: { "src/gone.ts": "is not there" } })),
      ],
      "a service that it imports": [
        /client cannot use src\/notes\.ts, which is services/,
        hook('import type { Notes } from "./notes.ts";'),
      ],
    },
    {
      "a hook that uses only Node": hook('import { readFileSync } from "node:fs";'),
      "types, and a file of ours that is loaded later": hook(
        'import type { Note } from "./note.ts";\nexport type { Note };\nexport const later = () => import("./note.ts");',
      ),
      "a start file": hook("", "src/hook.ts", "start"),
    },
  );
  test("switches the rules off only there, and shows the reason", async () => {
    await using product = copyOf(without);
    hook()(product);
    product.write("src/other.ts", "export const read = async () => 1;\n");
    line(product, { path: "src/other.ts", kind: "client", holds: "another client file" });
    const written = await product.standard("--write");
    assert.ok(written.passed, written.says);
    const found = await product.typecheck();
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0] ?? "", /^src\/other\.ts.*asyncFunction/);
    assert.match(
      readFileSync(join(product.folder, "AGENTS.md"), "utf8"),
      /\| `src\/hook\.ts` \| Effect takes too long to load \|/,
    );
  });
  test("takes only what was old once there is a map", async () => {
    assert.match((await judged(main, hook())).says, /`plain` only gets shorter/);
    await using product = copyOf(main);
    hook()(product);
    settings(product, ({ plain, ...now }) => ({ ...now, old: ["src/hook.ts"] }));
    product.merge();
    settings(product, ({ old, ...now }) => ({
      ...now,
      plain: { "src/hook.ts": "Effect takes too long to load" },
    }));
    const { passed, says } = await product.standard("--write");
    assert.ok(passed, says);
  });
});
