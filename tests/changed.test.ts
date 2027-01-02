/** Which parts a change can break. What is left out here is not checked before a merge. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  affected,
  type Change,
  type Hit,
  inBoth,
  JOBS,
  jobs,
  type Lock,
  lost,
} from "../scripts/changed.ts";
import { linked, type Manifest, type Packages } from "../scripts/parts.ts";

const use = (...names: string[]) => Object.fromEntries(names.map((name) => [name, "workspace:*"]));
const check = { check: "x" };
const manifests: Record<string, Manifest> = {
  ".": { name: "kit", scripts: check, dependencies: use("access-client") },
  "packages/words": { name: "words" },
  "packages/database": { name: "database", dependencies: use("words") },
  "products/access": { name: "access", scripts: check },
  "products/access/packages/client": { name: "access-client" },
  "products/access/packages/core": { name: "access-core", dependencies: use("access-client") },
  "products/mail": { name: "mail", scripts: { ...check, "test:browser": "x" } },
  "products/crm": { name: "crm", scripts: check, devDependencies: use("database") },
  "products/tables": { name: "tables", scripts: check },
  "products/tables/packages/server": {
    name: "tables-server",
    dependencies: use("database", "access-client"),
  },
  "apps/demo": { name: "demo", scripts: check, dependencies: use("access-client") },
};
const graph = (changed: Record<string, Manifest | undefined> = {}): Packages =>
  linked(
    Object.entries({ ...manifests, ...changed }).flatMap(([folder, manifest]) =>
      manifest ? [[folder, manifest] as [string, Manifest]] : [],
    ),
  );
const now = graph();
const hits = (files: string[], more: Partial<Change> = {}) => affected({ files, now, ...more });
const hit = (files: string[], more: Partial<Change> = {}) => [...hits(files, more).keys()].sort();
const EVERYTHING = [
  ".",
  "apps/demo",
  "products/access",
  "products/crm",
  "products/mail",
  "products/tables",
];

test("a change in one product checks that product, also deep in it", () => {
  assert.deepEqual(hit(["products/crm/src/a.ts"]), ["products/crm"]);
  assert.deepEqual(hit(["products/tables/packages/server/src/a.ts"]), ["products/tables"]);
  assert.deepEqual(hit(["products/access/packages/core/src/a.ts"]), ["products/access"]);
});
test("a change in a package that others may use checks its product and everyone who uses it", () => {
  assert.deepEqual(hit(["products/access/packages/client/src/a.ts"]), [
    ".",
    "apps/demo",
    "products/access",
    "products/tables",
  ]);
});
test("so does a change in what that package is built with", () => {
  assert.deepEqual(hit(["products/access/tsconfig.json"]), [
    ".",
    "apps/demo",
    "products/access",
    "products/tables",
  ]);
});
test("the tests of such a package, and words, reach nobody else", () => {
  assert.deepEqual(hit(["products/access/packages/client/test/a.test.ts"]), ["products/access"]);
  assert.deepEqual(
    [...hits(["products/access/packages/client/README.md"])],
    [["products/access", { why: "products/access/packages/client/README.md", only: "check" }]],
  );
  assert.deepEqual(hit(["packages/words/test/a.test.ts"]), ["."]);
  // A skill is a text that ships.
  assert.deepEqual(hit(["packages/words/skills/a.md"]), [".", "products/crm", "products/tables"]);
});
test("the documentation is checked when the words of anything change, because it links to them", () => {
  const withDocs = graph({ "apps/docs": { name: "docs", scripts: check } });
  const found = (path: string) => [...affected({ files: [path], now: withDocs })];
  assert.deepEqual(found("products/crm/docs/api.md"), [
    ["apps/docs", { why: "products/crm/docs/api.md", only: "check" }],
    ["products/crm", { why: "products/crm/docs/api.md", only: "check" }],
  ]);
  assert.deepEqual(
    found("docs/effect.md").map(([part]) => part),
    ["apps/docs", "."],
  );
  assert.deepEqual(
    found("products/crm/src/a.ts").map(([part]) => part),
    ["products/crm"],
  );
});
const why = (...files: string[]) =>
  Object.fromEntries([...hits(files)].map(([part, { only }]) => [part, only]));
test("words, code and packing run more and more, in whatever order the files come", () => {
  const [words, code, packing] = ["README.md", "src/a.ts", "Dockerfile"].map(
    (name) => `products/crm/${name}`,
  ) as [string, string, string];
  for (const [files, only] of [
    [[words], "check"],
    [[words, code], "own"],
    [[code, words], "own"],
    [[packing, code, words], "packed"],
    [["products/crm/package.json"], "packed"],
  ] as const)
    assert.deepEqual(why(...files), { "products/crm": only }, files.join());
});
test("a change in shared code checks Kit and whoever uses it, also through another package", () => {
  assert.deepEqual(hit(["packages/words/src/a.ts"]), [".", "products/crm", "products/tables"]);
});
test("shared code runs the tests of whoever uses it, and only the template packs it", () => {
  const withTemplate = graph({
    "products/template": { name: "template", scripts: check, dependencies: use("database") },
  });
  const found = (...files: string[]) =>
    Object.fromEntries(
      [...affected({ files, now: withTemplate })].map(([part, { only }]) => [part, only]),
    );
  const shared = "packages/database/src/a.ts";
  const users = {
    "products/crm": "tests",
    "products/tables": "tests",
    "products/template": "packed",
  };
  assert.deepEqual(found(shared), { ".": "own", ...users });
  // Its own code changed too.
  assert.deepEqual(found(shared, "products/crm/src/a.ts"), {
    ".": "own",
    ...users,
    "products/crm": "own",
  });
  // The package of another product is shared code for everybody else.
  const { "products/access": own, "products/tables": user } = found(
    "products/access/packages/client/src/a.ts",
  );
  assert.deepEqual([own, user], ["own", "tests"]);
});
test("a change in Kit checks Kit", () => {
  assert.deepEqual(
    hit([
      ...["src/calls.ts", "README.md", "scripts/plugins.ts"],
      ...[".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"],
    ]),
    ["."],
  );
});
test("a change in what runs everything runs everything, also in a file that nobody thought of", () => {
  for (const path of [
    ".github/workflows/parts.yml",
    ".github/actions/prepare/action.yml",
    ".node-version",
    "pnpm-workspace.yaml",
    "pnpm-lock.yaml",
    "package.json",
    "tsconfig.json",
    "scripts/deploy.mjs",
    "lint/rules.js",
    ".npmrc",
  ])
    assert.deepEqual(hit([path]), EVERYTHING, path);
  assert.deepEqual(why(".github/workflows/parts.yml"), {
    ...Object.fromEntries(EVERYTHING.map((part) => [part, "tests"])),
    ".": "rules",
  });
});
test("a change in the plan of the jobs checks Kit, whose tests read it, and no product", () => {
  for (const path of [
    ".github/workflows/ci.yml",
    ".github/workflows/nightly.yml",
    ".github/dependabot.yml",
    "scripts/changed.ts",
  ])
    assert.deepEqual(why(path), { ".": "rules" }, path);
});
test("a change in what judges the code runs only `check` of everything", () => {
  for (const path of [
    "scripts/standard.mjs",
    "scripts/borders.ts",
    "scripts/lint/plugin.ts",
    ".oxlintrc.json",
    ".oxfmtrc.json",
  ])
    assert.deepEqual(
      [...hits([path])].map(([part, { only }]) => `${part} ${only}`).sort(),
      EVERYTHING.map((part) => `${part} ${part === "." ? "rules" : "check"}`),
      path,
    );
});
test("what judges the code of one product runs only its `check`", () => {
  for (const name of ["standard.json", ".oxlintrc.json", ".oxfmtrc.json"])
    assert.deepEqual(
      [...hits([`products/crm/${name}`])].map(([part, { only }]) => [part, only]),
      [["products/crm", "check"]],
    );
});
test("a new version in the catalog counts through the lockfile, and another setting counts for everyone", () => {
  const workspace = {
    packages: ["products/*"],
    catalog: { zod: "1.0.0" },
    minimumReleaseAge: 1440,
  };
  const between = (more: object): string[] =>
    hit(["pnpm-workspace.yaml"], { workspaces: [workspace, { ...workspace, ...more }] });
  assert.deepEqual(between({ catalog: { zod: "2.0.0" }, packages: ["products/*", "apps/*"] }), [
    ".",
  ]);
  assert.deepEqual(between({ minimumReleaseAge: 0 }), EVERYTHING);
});
test("a product that is gone is a change of Kit, and a package that is gone checks who used it", () => {
  assert.deepEqual(hit(["products/old/package.json"]), ["."]);
  const without = graph({ "packages/words": undefined, "packages/database": { name: "database" } });
  assert.deepEqual(hit(["packages/words/src/a.ts"], { now: without, before: now }), [
    ".",
    "products/crm",
    "products/tables",
  ]);
});
test("a file that moves counts for both places", () => {
  // `git diff --no-renames` names both.
  assert.deepEqual(hit(["products/mail/src/a.ts", "products/crm/src/a.ts"]), [
    "products/crm",
    "products/mail",
  ]);
});

test("a new version in the lockfile checks only whoever gets it", () => {
  const lock = (deep: string, tool: string, client = "1.0.0"): Lock => ({
    importers: {
      ".": {},
      "packages/words": { devDependencies: { tool: { version: tool } } },
      "packages/database": { dependencies: { pg: { version: "1.0.0" } } },
      "products/access": {},
      "products/access/packages/client": { dependencies: { http: { version: client } } },
      "products/mail": { dependencies: { other: { version: "1.0.0" } } },
      "products/crm": {
        devDependencies: { database: { version: "link:../../packages/database" } },
      },
      "products/tables": {},
      "products/tables/packages/server": {
        dependencies: {
          database: { version: "link:../../../../packages/database" },
          "access-client": { version: "link:../../../access/packages/client" },
        },
      },
    },
    snapshots: {
      "pg@1.0.0": { dependencies: { deep } },
      [`deep@${deep}`]: {},
      "other@1.0.0": {},
      [`tool@${tool}`]: {},
      [`http@${client}`]: {},
    },
  });
  const between = (from: Lock, to: Lock) => hit(["pnpm-lock.yaml"], { locks: [from, to] });
  const before = lock("1.0.0", "1.0.0");
  assert.deepEqual(between(before, lock("1.0.1", "1.0.0")), [
    ".",
    "products/crm",
    "products/tables",
  ]);
  assert.deepEqual(between(before, lock("1.0.0", "1.0.1")), ["."]);
  assert.deepEqual(between(before, lock("1.0.0", "1.0.0", "1.0.1")), [
    "products/access",
    "products/tables",
  ]);
  assert.deepEqual(between(before, before), []);
});

const all = { why: "", only: "all" } as const;
const names = (packages: Packages, part: string, only: Hit["only"] = "all", isNight = false) =>
  jobs(packages, [[part, { why: "", only }]], isNight).map(({ name }) => name);
test("after a merge only what both sides can break is tested again", () => {
  const both = (one: string[], other: string[]) => [...inBoth(hits(one), hits(other)).keys()];
  assert.deepEqual(both(["products/crm/src/a.ts"], ["products/mail/src/a.ts"]), []);
  assert.deepEqual(both(["products/crm/src/a.ts"], []), []);
  assert.deepEqual(both(["products/crm/src/a.ts"], ["packages/database/src/a.ts"]), [
    "products/crm",
  ]);
});
test("each part has the jobs that it has scripts for, and `check` comes first", () => {
  assert.deepEqual(
    jobs(now, [
      ["products/mail", all],
      ["products/crm", all],
    ]).map(({ name }) => name),
    ["mail check", "crm check", "mail test:browser"],
  );
  assert.deepEqual(names(now, "products/mail", "check"), ["mail check"]);
});
test("a pull request waits for the jobs that matter, and the night runs all", () => {
  const scripts = Object.fromEntries(JOBS.map((name) => [name, "x"]));
  const mail = graph({ "products/mail": { name: "mail", scripts } });
  const runs = (only: Hit["only"]) =>
    names(mail, "products/mail", only).map((name) => name.slice("mail ".length));
  assert.deepEqual(runs("tests"), ["check", "test:postgres"]);
  assert.deepEqual(runs("own"), ["check", "test:postgres", "test:browser"]);
  assert.deepEqual(runs("packed"), [...runs("own"), "test:package", "test:image"]);
  assert.deepEqual(runs("all"), JOBS);
});
test("a job can be split, and say what it needs", () => {
  const office = graph({
    "products/office": {
      name: "office",
      scripts: {
        check: "pnpm a && pnpm b",
        a: "x",
        b: "x",
        "test:postgres": "x",
        "test:failures": "x",
        "nightly:long": "x",
      },
      ci: {
        check: { split: ["a", "b"] },
        b: { shards: 2, needs: ["poppler", "history"] },
        "test:postgres": { postgres: "pgvector/pgvector:pg18" },
        "nightly:long": { minutes: 90 },
      },
    },
  });
  assert.deepEqual(names(office, "products/office"), [
    "office a",
    "office b 1/2",
    "office b 2/2",
    "office test:postgres",
    "office test:failures",
  ]);
  assert.deepEqual(names(office, "products/office", "check"), [
    "office a",
    "office b 1/2",
    "office b 2/2",
  ]);
  assert.deepEqual(names(office, "products/office", "all", true), ["office nightly:long"]);
  const [, first, , last, failures] = jobs(office, [["products/office", all]]);
  assert.equal(first?.needs, "poppler history");
  assert.equal(first?.reports, "office-b-1-2");
  assert.equal(last?.postgres, "pgvector/pgvector:pg18");
  assert.equal(failures?.postgres, "pgvector/pgvector:pg18");
});
test("more jobs than GitHub takes, and a need of a script that is not there, are refused", () => {
  const scripts = { check: "x" };
  assert.throws(
    () =>
      names(
        graph({ "products/big": { name: "big", scripts, ci: { check: { shards: 257 } } } }),
        "products/big",
      ),
    /at most 256/,
  );
  assert.throws(
    () =>
      names(
        graph({ "products/big": { name: "big", scripts, ci: { "test:gone": {} } } }),
        "products/big",
      ),
    /no such script/,
  );
});
test("a job that a change takes away is named, and not that of a product that is gone", () => {
  assert.deepEqual(lost(now, graph({ "products/mail": { name: "mail", scripts: check } })), [
    "products/mail test:browser",
  ]);
  assert.deepEqual(lost(now, graph({ "products/mail": undefined })), []);
});
