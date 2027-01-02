/** Who may use whom across the parts of this repository. Each test breaks the rule on purpose. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { broken, uncopied, unseen } from "../scripts/borders.ts";
import { linked, type Manifest } from "../scripts/parts.ts";

const use = (...names: string[]) => Object.fromEntries(names.map((name) => [name, "workspace:*"]));
const CLIENT = "products/access/packages/client";
const PARSER = "products/doc-parser/packages/client";
const manifests: Record<string, Manifest> = {
  ".": { name: "kit", dependencies: use("@x/shared", "@x/client") },
  "packages/shared": { name: "@x/shared" },
  "packages/other": { name: "@x/other" },
  "products/access": { name: "access" },
  [CLIENT]: { name: "@x/client" },
  "products/access/packages/core": { name: "@x/core", dependencies: use("@x/client") },
  "products/doc-parser": { name: "doc-parser" },
  [PARSER]: { name: "@x/parser" },
  "products/mail": { name: "mail", dependencies: use("@x/shared") },
  "products/crm": {
    name: "crm",
    dependencies: { ...use("@x/shared", "@x/client"), effect: "4.2.3" },
  },
  "products/tables": { name: "tables", version: "1.0.0", devDependencies: { vitest: "5.1.2" } },
  "products/tables/packages/server": {
    name: "@x/tables-server",
    version: "1.0.0",
    dependencies: use("@x/shared"),
  },
};
const graph = (changed: Record<string, Manifest> = {}) =>
  linked(Object.entries({ ...manifests, ...changed }));
/** What is said about one file with this text, and with these changes to the manifests. */
const says = (path: string, text: string, changed: Record<string, Manifest> = {}) =>
  broken(graph(changed), new Map([[path, text]])).map((problem) => problem.join(": "));

test("nothing is wrong with the manifests of these tests", () => {
  assert.deepEqual(says("products/crm/src/a.ts", ""), []);
});
test("an import is judged by the package.json that is closest", () => {
  assert.deepEqual(says("products/tables/packages/server/src/a.ts", 'import "@x/shared";'), []);
  assert.match(
    says("products/tables/src/a.ts", 'import "@x/shared";').join(),
    /Add @x\/shared to products\/tables\/package.json/,
  );
});
test("a client that is open may be used by all, and another only by whom it names", () => {
  assert.deepEqual(says("products/crm/src/a.ts", 'import "@x/client/effect";'), []);
  assert.deepEqual(
    says("products/brain/src/a.ts", 'import "@x/parser";', {
      "products/brain": { name: "brain", dependencies: use("@x/parser") },
    }),
    [],
  );
  assert.match(
    says("products/crm/src/a.ts", 'import "@x/parser";').join(),
    /must not use products\/doc-parser\/packages\/client/,
  );
});
test("what is behind an open client stays closed", () => {
  assert.match(
    says("products/crm/src/a.ts", 'import "@x/core";').join(),
    /must not use products\/access\/packages\/core/,
  );
  assert.match(
    says(`${CLIENT}/src/a.ts`, 'import "../../core/src/a.ts";').join(),
    /must not reach out of its folder/,
  );
  const open = {
    [CLIENT]: { name: "@x/client", dependencies: use("@x/inner") },
    "products/access/packages/inner": { name: "@x/inner" },
  };
  assert.match(
    says("products/crm/src/a.ts", "", open).join(),
    /Others may use this package, but not products\/access\/packages\/inner/,
  );
});
test("a library that only the top has is not there when the product runs alone", () => {
  assert.match(
    says("products/crm/src/a.ts", 'import "yaml";').join(),
    /Add yaml to products\/crm\/package.json. It is found here only by luck/,
  );
  assert.deepEqual(says("products/crm/src/a.ts", 'import "node:fs"; import "effect/Schema";'), []);
});
test("tests may use the tools of the whole part, and what ships may not", () => {
  assert.deepEqual(says("products/tables/packages/server/src/a.test.ts", 'import "vitest";'), []);
  assert.match(
    says("products/tables/packages/server/src/a.ts", 'import "vite";').join(),
    /Add vite/,
  );
});
test("an import in a text or a comment is none", () => {
  assert.deepEqual(
    says("products/crm/src/a.ts", 'const bad = `import "@x/core"`; // import "mail"'),
    [],
  );
});
test("refuses a circle, a name that is there twice, and a second version number in one product", () => {
  assert.match(
    says("a.ts", "", {
      "packages/shared": { name: "@x/shared", devDependencies: use("@x/other") },
      "packages/other": { name: "@x/other", dependencies: use("@x/shared") },
    }).join(),
    /goes round in a circle: packages\/shared -> packages\/other -> packages\/shared/,
  );
  assert.match(
    says("a.ts", "", { "products/new": { name: "mail" } }).join(),
    /Give it a name of its own/,
  );
  assert.match(
    says("a.ts", "", {
      "products/tables/packages/server": { name: "@x/tables-server", version: "1.0.1" },
    }).join(),
    /Its version is 1.0.1/,
  );
});
test("the test kit stays in tests", () => {
  const kit = { "packages/testing": { name: "@miso-agent-stack/testing" } };
  const crm = (kind: "dependencies" | "devDependencies") => ({
    ...kit,
    "products/crm": { name: "crm", [kind]: use("@miso-agent-stack/testing") },
  });
  const text = 'import "@miso-agent-stack/testing/node";';
  assert.deepEqual(says("products/crm/test/a.test.ts", text, crm("devDependencies")), []);
  assert.match(
    says("products/crm/src/a.ts", text, crm("devDependencies")).join(),
    /src\/a\.ts: Use @miso-agent-stack\/testing in tests only/,
  );
  assert.match(
    says("products/crm/test/a.test.ts", text, crm("dependencies")).join(),
    /package\.json: Move @miso-agent-stack\/testing to devDependencies/,
  );
});
test("a product that is cut out of the repository leaves the test kit behind", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "slice-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  execFileSync(process.execPath, ["scripts/slice.ts", "products/tables", folder]);
  assert(existsSync(join(folder, "packages/database/package.json")));
  assert(!existsSync(join(folder, "packages/testing")));
});
test("keeps the tools for AI out of Mail", () => {
  assert.match(
    says("a.ts", "", {
      "products/mail": {
        name: "mail",
        dependencies: { "@miso-agent-stack/product": "workspace:*" },
      },
    }).join(),
    /Remove @miso-agent-stack\/product. Mail has no tools for AI/,
  );
});
test("refuses a folder that nothing looks at", () => {
  const workspace =
    "packages:\n  - products/*\n  - products/*/packages/*\n  - '!products/access/packages/old'\n";
  const found = (...files: string[]) =>
    unseen(files, graph(), workspace)
      .map((problem) => problem.join(": "))
      .join("\n");
  assert.equal(
    found("products/crm/package.json", "products/crm/src/a.ts", `${CLIENT}/package.json`),
    "",
  );
  assert.match(found("products/new/src/a.ts"), /Nothing looks at this folder/);
  assert.match(found("products/a.ts"), /Nothing looks at it here/);
  assert.match(found("products/crm/hidden/package.json"), /Name its folder in pnpm-workspace/);
  assert.match(
    found("products/access/packages/old/package.json"),
    /Name its folder in pnpm-workspace/,
  );
});

test("a part brings nothing that the repository has once", () => {
  const found = (path: string) => unseen([path], graph(), "packages:\n  - products/*\n");
  for (const path of [
    ...["pnpm-lock.yaml", "packages/core/bun.lock", ".npmrc", ".nvmrc", ".node-version"],
    ...[".github/workflows/ci.yml", ".github/dependabot.yml", "renovate.json"],
    ...["scripts/standard.mjs", "scripts/bench.mjs", "vendor/agent-access-client-0.5.1.tgz"],
  ])
    assert.match(found(`products/crm/${path}`).join(), /has this once/, path);
  for (const path of [
    ...["pnpm-lock.yaml", ".github/dependabot.yml", "scripts/standard.mjs"],
    ...["products/crm/scripts/pack.sh", "products/crm/vendor/LICENSE-lucide"],
    ...["products/office/.github/actions/engine/action.yml"],
    ...["products/crm/tests/fixtures/app/pnpm-lock.yaml"],
  ])
    assert.doesNotMatch(found(path).join(), /has this once/, path);
});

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
    /Add @x\/other to products\/crm\/package.json/,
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
test("an image copies only what is here", () => {
  const files = ["package.json", "products/crm/src/a.ts", "products/crm/web/page.html"];
  const copies = (text: string) => uncopied(files, new Map([["Dockerfile", text]])).map(String);
  assert.deepEqual(
    copies(
      "COPY package.json ./\nCOPY --chown=node products/crm/ products/*/web/ x/\nCOPY --from=build /out ./\nCOPY . .",
    ),
    [],
  );
  assert.match(copies("COPY package.json \\\n  effect.json ./").join(), /copy effect\.json/);
});
