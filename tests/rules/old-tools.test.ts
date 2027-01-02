/** A product that still has Biome and a type check of its own is judged as before. This goes with the last one of them. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { type Change, cases, type Folder, judged, smallProduct } from "./small-product.ts";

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
  "a check without the types": [
    /Add a script `typecheck` and let `check` run it/,
    ({ edit }) => edit("package.json", (text) => text.replace("pnpm run typecheck && ", "")),
  ],
};

describe("A product with the old tools", { concurrency: 4 }, () => {
  let main: Folder;
  before(async () => {
    main = await smallProduct();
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
