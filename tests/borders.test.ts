/** Who may use whom across the parts of this repository. Each test breaks the rule on purpose. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { broken } from "../scripts/borders.ts";
import { linked, type Manifest } from "../scripts/parts.ts";

const use = (...names: string[]) => Object.fromEntries(names.map((name) => [name, "workspace:*"]));
const manifests: Record<string, Manifest> = {
  ".": { name: "kit", dependencies: use("@x/shared") },
  "packages/shared": { name: "@x/shared" },
  "packages/other": { name: "@x/other" },
  "products/mail": { name: "mail", dependencies: use("@x/shared") },
  "products/crm": { name: "crm", dependencies: use("@x/shared") },
};
/** What is said about one file with this text, and with these changes to the manifests. */
function says(path: string, text: string, changed: Record<string, Manifest> = {}) {
  const all = linked(
    new Map(
      Object.entries({ ...manifests, ...changed }).map(([folder, manifest]) => [
        folder,
        { manifest, uses: [] },
      ]),
    ),
  );
  return broken(all, new Map([[path, text]])).map((problem) => problem.join(": "));
}

test("a product may use its own files, the shared packages and what is published", () => {
  const text = `import { a } from "./a.ts";\nimport "@x/shared/part";\nimport "effect";\n`;
  assert.deepEqual(says("products/crm/src/b.ts", text), []);
});
for (const [what, path, text, expected] of [
  [
    "a product by its path",
    "products/crm/src/a.ts",
    'import "../../mail/src/b.ts";',
    /crm must not use products\/mail/,
  ],
  ["a product by its name", "products/crm/src/a.ts", 'await import("mail");', /must not use/],
  [
    "a product from shared code",
    "packages/shared/src/a.ts",
    'export * from "crm";',
    /Shared code must not use products\/crm/,
  ],
  [
    "Kit from shared code",
    "packages/shared/src/a.ts",
    'import "../../../src/calls.ts";',
    /Shared code must not use Kit/,
  ],
  ["a product from Kit", "src/a.ts", 'import "../products/crm/src/a.ts";', /Kit must not use/],
  ["Kit from a product", "products/crm/src/a.ts", 'import "../../../src/calls.ts";', /Kit itself/],
  [
    "shared code by its path",
    "products/crm/src/a.ts",
    'import "../../../packages/shared/src/a.ts";',
    /Import @x\/shared by its name/,
  ],
  [
    "shared code that it does not name",
    "products/crm/src/a.ts",
    'import "@x/other";',
    /Add @x\/other to the package.json/,
  ],
] as const)
  test(`refuses ${what}`, () => {
    const found = says(path, text);
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0] ?? "", expected);
  });
test("refuses a product in the package.json of another, and an old version of shared code", () => {
  const mail = { name: "mail", dependencies: { crm: "1.0.0", "@x/shared": "0.1.0" } };
  const found = says("products/mail/src/a.ts", "", { "products/mail": mail });
  assert.match(found.join("\n"), /must not use products\/crm[\s\S]*Write "workspace:\*"/);
});
