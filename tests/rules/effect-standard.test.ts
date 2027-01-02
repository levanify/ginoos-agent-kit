/** The map and the settings of products on Effect: each rule names its mistake, and no known way around works. */
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import {
  add,
  type Change,
  cases,
  copyOf,
  type Folder,
  json,
  judged,
  line,
  MAP,
  notes,
  settings,
  smallProduct,
} from "./small-product.ts";

let main: Folder;
before(async () => {
  main = await smallProduct();
});
after(() => main[Symbol.dispose]());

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
        text.replace('"type": "module"', '"type": "module", "exports": { ".": "./src/index.ts" }'),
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
    ({ edit }) => edit("AGENTS.md", (text) => text.replace("`src/rules.ts`", "`src/`")),
  ],
};
/** Without the product package, as one repository has to be. */
const alone: Change = (product) => {
  edges(product);
  settings(product, (now) => ({ ...now, ownEdge: "src/http.ts" }));
};
const WAYS_AROUND: Record<string, [RegExp, Change]> = {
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
        text.replace(
          '"dependencies": {',
          '"dependencies": { "@miso-agent-stack/product": "file:x.tgz",',
        ),
      );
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
  "plugins of its own": [
    /Let it extend `effect\.json` at the top/,
    ({ edit }) =>
      edit("tsconfig.json", (text) =>
        text.replace('"compilerOptions": {', '"compilerOptions": { "plugins": [],'),
      ),
  ],
  "another version of Effect": [
    /Use effect 4\.2\.3, without a range/,
    ({ edit }) =>
      edit("package.json", (text) => text.replace('"effect": "4.2.3"', '"effect": "^4.2.3"')),
  ],
};
describe("The standard for Effect", { concurrency: 3 }, () => {
  cases(() => main, { ...PLACES, ...WAYS_AROUND });
  test("allows HTTP of Effect in the one edge file that a product names, and no SQL", async () => {
    using product = copyOf(main);
    alone(product);
    add("src/http.ts", 'export type { SqlClient } from "effect/sql";')(product);
    await product.standard("--write");
    assert.equal(await product.standard(), "");
    assert.deepEqual(await product.lint(), [
      "src/http.ts kit(imports)",
      "src/more.ts kit(imports)",
    ]);
  });
  test("takes a name that a folder has no types for as a mistake that was noticed", async () => {
    using product = copyOf(main);
    product.write("words/count.ts", "export const count = (text: string) => text.length;\n");
    line(product, { path: "words/", kind: "rules", holds: "counting, without Node and a browser" });
    product.write(
      "words/tsconfig.json",
      json({
        ...{ extends: "../tsconfig.json", include: ["."] },
        compilerOptions: { lib: ["ES2024"], types: [] },
      }),
    );
    assert.equal(await product.standard("--write", "--prove"), "");
  });
  test("says when the linter does not notice a mistake, and when it cannot run at all", async () => {
    const stub = (code: string) => (product: Folder) => {
      product.write("node_modules/.bin/effect-tsgo", `#!/bin/sh\n${code}\n`);
      chmodSync(join(product.folder, "node_modules/.bin/effect-tsgo"), 0o755);
    };
    const silent = await judged(main, stub("exit 0"), "--prove");
    assert.match(silent, /proof\s+src\n\s+`pnpm run lint` does not notice .* here, and ends well/);
    const broken = stub('echo "Error: Cannot find module effect-tsgo"; exit 1');
    const says = await judged(main, broken, "--prove");
    assert.match(says, /`pnpm run lint` ends before it looks at the code: .*effect-tsgo/);
    assert.doesNotMatch(says, /does not notice/);
  });
  test("writes the table and the settings of the linter from the map", async () => {
    using product = copyOf(main);
    product.write("src/words.ts", "export const x = 1;\n");
    line(product, { path: "src/words.ts", kind: "rules", holds: "what words mean" });
    assert.match(await product.standard(), /AGENTS\.md/);
    product.remove(".oxlintrc.json");
    await product.standard("--write");
    assert.equal(await product.standard(), "");
  });
});
