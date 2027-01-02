/** A test that passes on the old code says nothing about the mistake that a change repairs. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  byPart,
  failuresOf,
  fixesIn,
  onOldCode,
  proves,
  testsFor,
  unproven,
} from "../scripts/fails-first.ts";

const commit = (subject: string, body = "", paths: string[] = []) => ({
  id: "1",
  subject,
  body,
  paths,
});

test("a fix needs a proof, unless its commit says why there is none", () => {
  const { open, excused } = fixesIn([
    commit("fix(crm): keep the owner of a company"),
    commit("fix: count the last page"),
    commit(
      "fix(mail)!: send once",
      "Two servers sent it.\n\nNo failing test: it needs two machines\n",
    ),
    commit("fix(tables): say nothing", "No failing test:\n"),
    commit("feat(crm): prefix a name"),
    commit("docs: how to fix: a list"),
  ]);
  assert.deepEqual(
    open.map(({ subject }) => subject),
    [
      "fix(crm): keep the owner of a company",
      "fix: count the last page",
      "fix(tables): say nothing",
    ],
  );
  assert.deepEqual(excused, ["fix(mail)!: send once: it needs two machines"]);
});

test("each fix needs a proof in a part that it changes", () => {
  const crm = commit("fix(crm): one", "", [
    "products/crm/src/a.ts",
    "products/crm/tests/a.test.ts",
  ]);
  const mail = commit("fix(mail): two", "", ["products/mail/src/b.ts"]);
  const shared = commit("fix(database): three", "", ["packages/database/src/c.ts"]);
  const fails = (part: string) => ({ part, name: "", message: "" });
  const left = (...parts: string[]) =>
    unproven([crm, mail, shared], parts.map(fails)).map(({ subject }) => subject);
  assert.deepEqual(left("products/crm"), ["fix(mail): two", "fix(database): three"]);
  assert.deepEqual(left("products/crm", "products/mail", "."), []);
  assert.deepEqual(left("products/crm", "products/mail", "packages/database"), []);

  const changed = [
    "products/crm/tests/a.test.ts",
    "products/crm/tests/other.test.ts",
    "products/mail/tests/b.test.ts",
    "products/mail/tests/support.ts",
    "products/tables/tests/d.test.ts",
  ];
  // The one that came with the fix, and where none did, all of that part.
  assert.deepEqual(testsFor([crm, mail], changed), [
    "products/crm/tests/a.test.ts",
    "products/mail/tests/b.test.ts",
  ]);
});

test("each fix is looked at once, in the first part whose code it changes", () => {
  const all = [
    commit("fix(mail): one", "", ["products/mail/tests/a.test.ts", "products/mail/src/a.ts"]),
    commit("fix(crm): two", "", ["products/mail/tests/b.test.ts", "products/crm/src/b.ts"]),
    commit("fix(mail): three", "", ["products/mail/src/c.ts", "products/crm/src/c.ts"]),
    commit("fix: four", "", ["src/home.ts"]),
  ];
  assert.deepEqual(
    [...byPart(all)].map(([part, own]) => [part, own.map(({ subject }) => subject)]),
    [
      ["products/mail", ["fix(mail): one", "fix(mail): three"]],
      ["products/crm", ["fix(crm): two"]],
      [".", ["fix: four"]],
    ],
  );
});

/** A repository with a mistake in `add`, and what the new test says of it. */
function before(tests: string) {
  const repo = mkdtempSync(join(tmpdir(), "fails-first-test-"));
  const write = (path: string, text: string) => {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  const git = (...words: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...words], {
      cwd: repo,
      encoding: "utf8",
    });
  try {
    write("package.json", '{ "type": "module" }');
    write("src/add.js", "export const add = (a, b) => a - b;");
    git("init", "--quiet");
    git("add", ".");
    git("commit", "--quiet", "--message", "feat: add");
    write("src/add.js", "export const add = (a, b) => a + b;\nexport const sum = add;");
    write("tests/two.js", "export const two = 2;");
    write(
      "tests/add.test.js",
      `import assert from "node:assert"; import { test } from "node:test";\n${tests}`,
    );
    write("products/new/tests/new.test.js", "throw Error('nothing was here')");
    const files = ["tests/add.test.js", "products/new/tests/new.test.js"];
    return onOldCode(repo, "HEAD", ["src/add.js", "tests/two.js"], files, () => {});
  } finally {
    rmSync(repo, { recursive: true });
  }
}
test("a test that sees the mistake fails on the old code, with the new helpers of the tests", () => {
  const failures = before(`
    import { add } from "../src/add.js"; import { two } from "./two.js";
    test("adds", () => assert.equal(add(two, two), 4));
    test("knows nothing", () => assert.equal(add(two, 0), two));`);
  assert.deepEqual(
    failures.map(({ name }) => name),
    ["adds"],
  );
  assert.ok(failures.every(proves));
});
test("an error counts, and so does a test that never ends", () => {
  const failures = before(`
    import { add } from "../src/add.js";
    test("throws", () => { if (add(1, 1) !== 2) throw Error("one and one"); });
    test("hangs", { timeout: 200 }, () => new Promise((done) => { setTimeout(done, add(1, 1) === 2 ? 0 : 5000); }));`);
  assert.deepEqual(
    failures.filter(proves).map(({ name }) => name),
    ["throws", "hangs"],
  );
});
test("a test that passes on the old code, or only misses something new, proves nothing", () => {
  assert.deepEqual(
    before(`import { add } from "../src/add.js"; test("zero", () => assert.equal(add(1, 0), 1));`),
    [],
  );
  const missing = before(
    `import { sum } from "../src/add.js"; test("sum", () => assert.equal(sum(1, 1), 2));`,
  );
  assert.equal(missing.length, 1);
  assert.deepEqual(missing.filter(proves), []);
  const named = before(
    `import * as all from "../src/add.js"; test("sum", () => assert.equal(all.sum(1, 1), 2));`,
  );
  assert.deepEqual(named.map(proves), [false]);
});

test("a part that has Vitest too runs its tests for Node with Node", () => {
  const folder = mkdtempSync(join(tmpdir(), "fails-first-test-"));
  try {
    writeFileSync(
      join(folder, "a.test.ts"),
      `import { test } from "node:test"; test("one", () => { throw Error("not one"); });`,
    );
    const failures = failuresOf(folder, ["a.test.ts"], {
      name: "a",
      devDependencies: { vitest: "5" },
    });
    assert.deepEqual(
      failures.map(({ name }) => name),
      ["one"],
    );
  } finally {
    rmSync(folder, { recursive: true });
  }
  assert(!proves({ name: "a", message: "No test suite found in file a.test.ts" }));
});
test("the tests as they came with a fix can run on the code right before it", () => {
  const repo = mkdtempSync(join(tmpdir(), "fails-first-test-"));
  const git = (...words: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...words], {
      cwd: repo,
      encoding: "utf8",
    }).trim();
  const save = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(repo, dirname(path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    git("add", ".");
    git("commit", "--quiet", "--message", "one");
    return git("rev-parse", "HEAD");
  };
  const testWith = (runner: string) => `import assert from "node:assert";
    import { test } from "${runner}"; import { add } from "../src/add.js";
    test("adds", () => assert.equal(add(2, 2), 4));`;
  try {
    git("init", "--quiet");
    const base = save({
      "package.json": '{ "type": "module" }',
      "src/add.js": "export const add = (a, b) => a - b;",
    });
    const fix = save({
      "src/add.js": "export const add = (a, b) => a + b;",
      "tests/add.test.js": testWith("node:test"),
    });
    save({ "tests/add.test.js": testWith("another-runner") });
    const files = ["tests/add.test.js"];
    assert.deepEqual(onOldCode(repo, base, files, files, () => {}).filter(proves), []);
    const failures = onOldCode(repo, `${fix}^`, files, files, () => {}, fix);
    assert.deepEqual(failures.filter(proves).length, 1);
    // And on the fixed code it passes, so the fix is what it sees.
    assert.deepEqual(
      onOldCode(repo, fix, files, files, () => {}, fix),
      [],
    );
  } finally {
    rmSync(repo, { recursive: true });
  }
});
