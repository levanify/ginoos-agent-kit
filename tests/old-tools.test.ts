/** A product that still has Biome and a type check of its own is judged as before. This goes with the last one of them. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { type Change, cases, type Folder, judged, smallProduct } from "./small-product.ts";

const TEST = "tests/state.test.ts";
const TITLE = "a second click does nothing";
const WAYS_AROUND: Record<string, [RegExp, Change]> = {
  "a lint rule that is off": [
    /rule against explicit any as an error/,
    ({ edit }) =>
      edit("biome.json", (text) =>
        text.replace('"noExplicitAny":"error"', '"noExplicitAny":"off"'),
      ),
  ],
  "a lint rule that only warns": [
    /rule against floating promises as an error/,
    ({ edit }) =>
      edit("biome.json", (text) =>
        text.replace('"noFloatingPromises":"error"', '"noFloatingPromises":"warn"'),
      ),
  ],
  "a lint rule that is off for the code": [
    /Do not switch off the rule against explicit any for src/,
    ({ edit }) =>
      edit("biome.json", (text) => {
        const rules = { suspicious: { noExplicitAny: "off" } };
        const overrides = [{ includes: ["src/**"], linter: { rules } }];
        return JSON.stringify({ ...JSON.parse(text), overrides });
      }),
  ],
  "one file that the lint leaves out": [
    /Do not leave out !src\/rules\.ts/,
    ({ edit }) => edit("biome.json", (text) => text.replace('"**",', '"**","!src/rules.ts",')),
  ],
  "a test that stops at once": [
    /returns before it checks anything/,
    ({ edit }) => edit(TEST, (text) => text.replace(`${TITLE}", () => {`, "$&\n  return;")),
  ],
  "a test that is only in a comment": [
    /There is no test/,
    ({ edit }) => edit(TEST, (text) => `// "${TITLE}"\n${text.replace(TITLE, "Something")}`),
  ],
  "a check without the types": [
    /Add a script `typecheck` and let `check` run it/,
    ({ edit }) => edit("package.json", (text) => text.replace("pnpm run typecheck && ", "")),
  ],
};

describe("A product with the old tools", { concurrency: 4 }, () => {
  let main: Folder;
  before(async () => {
    main = await smallProduct();
    main.edit("standard.json", (text) => {
      const { catalogue: _, ...rest } = JSON.parse(text);
      return JSON.stringify(rest);
    });
    main.write(
      "catalogue.json",
      JSON.stringify({ tools: { append_to_note: [`${TEST}: ${TITLE}`] } }),
    );
    main.edit(
      TEST,
      (text) =>
        `import catalogue from "../catalogue.json" with { type: "json" };\nexport const offered = Object.keys(catalogue.tools);\n${text}`,
    );
    main.merge();
  });
  after(() => rmSync(main.folder, { recursive: true, force: true }));

  test("meets the standard as before", async () => {
    const { passed, says } = await judged(main, ({ edit }) =>
      edit("AGENTS.md", (text) => `${text}\n`),
    );
    assert.ok(passed, says);
  });
  cases(() => main, WAYS_AROUND);
  // These say that all is on. Only code with a mistake shows that it is not.
  test("a mistake is planted, and a lint that leaves the code out does not see it", async () => {
    const { says } = await judged(
      main,
      ({ edit }) => edit("biome.json", (text) => text.replace('"**",', '"**","!src/**",')),
      "--prove",
    );
    assert.match(says, /proof[\s\S]*src[\s\S]*does not notice an `any` here/);
  });
  test("a mistake is planted, and a compiler that leaves the code out does not see it", async () => {
    const { says } = await judged(
      main,
      ({ edit }) =>
        edit("tsconfig.json", (text) => text.replace('"include":["src",', '"include":[')),
      "--prove",
    );
    assert.match(says, /proof[\s\S]*src[\s\S]*does not notice a wrong type here/);
  });
});
