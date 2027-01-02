/** Our own lint rules, each with code that it refuses and code that it lets through, as the real linter sees them. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { before, test } from "node:test";
import { rules } from "../../scripts/lint/plugin.ts";
import { loosened, looseAt, settingsFor, wrappingIn } from "../../scripts/lint/settings.ts";

const here = resolve(import.meta.dirname, "../..");
const E = 'import { Effect } from "effect";\n';
const C = 'import { Cause, Effect, Schema } from "effect";\n';
const S = 'import { Effect, Schedule } from "effect";\n';
interface Cases {
  readonly bad: readonly string[];
  readonly good: readonly string[];
}
const CASES: Readonly<Record<string, Cases>> = {
  "full-effect-names": {
    bad: [
      `${E}const { orDie } = Effect;`,
      `${E}Effect["orDie"](work);`,
      `${E}Effect?.orDie(work);`,
      'import { orDie } from "effect/Effect";',
      'import { Effect as Fx } from "effect";\nconst { orDie } = Fx;',
    ],
    good: [
      `${E}const { name } = service;\nEffect.log(name);`,
      'import * as Fx from "effect/Effect";',
    ],
  },
  "keep-cause": {
    bad: [
      `${E}work.pipe(Effect.mapError(() => new Lost({})));`,
      `${E}Effect.mapError(work, () => new Lost({}));`,
      `${E}work.pipe(Effect.catch(() => Effect.fail(new Lost({}))));`,
      `${E}work.pipe(Effect.catch(() => { return Effect.fail(new Lost({})); }));`,
      `${E}Effect.tryPromise({ try: ask, catch: () => new Lost({}) });`,
      `${E}Effect.try({ try: ask, catch: () => new Lost({}) });`,
    ],
    good: [
      `${E}work.pipe(Effect.mapError((cause) => new Lost({ cause })));`,
      `${E}work.pipe(Effect.tapError(Effect.logError), Effect.mapError(() => new Lost({})));`,
      `${E}work.pipe(Effect.catch(() => Effect.succeed(1)));`,
      `${E}Effect.tryPromise({ try: ask, catch: (cause) => new Lost({ cause }) });`,
      "list.map(() => new Lost({}));",
    ],
  },
  "no-catch-all": {
    bad: [
      `${E}work.pipe(Effect.catch(() => Effect.succeed(1)));`,
      `${E}Effect.option(work);`,
      `${E}Effect.ignore(work);`,
      `${E}work.pipe(Effect.ignoreCause);`,
      'import { Effect as Fx } from "effect";\nFx.orElseSucceed(work, () => 1);',
      'import * as Fx from "effect/Effect";\nFx.catchCause(work, () => other);',
    ],
    good: [
      `${E}work.pipe(Effect.catchTag("NoteNotFound", () => Effect.succeed(1)));`,
      `${E}work.pipe(Effect.ignore({ log: true }));`,
      `${E}Effect.ignoreCause(work, { log: "Warn" });`,
      "promise.catch(() => 1);",
      `${E}// Effect.option(work)\nconst text = "Effect.option";`,
    ],
  },
  "no-clock-in-rules": {
    bad: ["Date.now();", "new Date();", "performance.now();"],
    good: ["new Date(at);", "clock.now();"],
  },
  "no-database-die": {
    bad: [
      `${E}read.pipe(Effect.catchTag("DatabaseBusy", Effect.die));`,
      `${E}read.pipe(Effect.catchIf(isDatabaseError, (error) => Effect.die(error)));`,
      `${E}const isFault = Predicate.isTagged("DatabaseBusy");\nread.pipe(Effect.catchIf(isFault, Effect.die));`,
      `${E}read.pipe(Effect.catchTags({ DatabaseError: (error) => Effect.die(error) }));`,
      `${C}const run = (database: Given) => Effect.gen(function* () { const done = yield* Effect.exit(database.read()); return yield* Effect.die(Cause.squash(done.cause)); });`,
      // Sites had this one.
      `${C}function open(db: Database["Service"]) { const all = (each) => db.transaction(each); return Effect.fn(function* (each, attempt) { const done = yield* Effect.exit(all(each)); const error = Cause.squash(done.cause); if (attempt > attemptsFor(error)) return yield* Effect.die(error); return 1; }); }`,
    ],
    good: [
      `${E}read.pipe(Effect.catchTag("Broken", Effect.die));`,
      `${E}read.pipe(Effect.catchTag("DatabaseBusy", () => Effect.succeed([])));`,
      // What passes was taken out before, so only a bug is left.
      `${C}const passes = Schema.is(Schema.Union([DatabaseUnavailable, LockTimeout]));\nfunction open(db: Database["Service"]) { return Effect.fn(function* (each) { const done = yield* Effect.exit(db.transaction(each)); const error = Cause.squash(done.cause); if (!passes(error)) return yield* Effect.die(error); return yield* busy(); }); }`,
      // Not of the database, and not squashed.
      `${C}const keys = Effect.gen(function* () { const lent = yield* Effect.exit(ask()); return yield* Effect.die(Cause.squash(lent.cause)); });`,
      `${C}const run = (database: Given) => Effect.gen(function* () { const row = yield* database.read(); return row ?? (yield* Effect.die(new Error("no row"))); });`,
      `${C}const say = (database: Given) => Effect.gen(function* () { const done = yield* Effect.exit(database.read()); yield* Effect.logError(Cause.squash(done.cause)); return yield* Effect.failCause(done.cause); });`,
    ],
  },
  "no-detached-work": {
    bad: [`${E}Effect.forkDetach(work);`, `${E}work.pipe(Effect.forkDetach);`],
    good: [`${E}Effect.forkScoped(work);`],
  },
  "no-dying-loop": {
    bad: [
      `${E}Effect.forever(round);`,
      `${E}round.pipe(Effect.delay("1 second"), Effect.forever);`,
      `${E}round.pipe(Effect.ignore({ log: true }), Effect.forever);`,
      `${S}round.pipe(Effect.repeat(Schedule.spaced("1 second")));`,
      `${S}Effect.repeat(round, { schedule: Schedule.forever });`,
      `${S}const often = Schedule.fixed("1 second");\nEffect.schedule(round, often);`,
    ],
    good: [
      `${E}round.pipe(Effect.ignoreCause({ log: true }), Effect.forever);`,
      `${E}const round = one.pipe(Effect.catchCause(Effect.logError));\nEffect.forever(round);`,
      `${S}round.pipe(Effect.exit, Effect.repeat(Schedule.spaced("1 second")));`,
      `${S}Effect.repeat(round, { schedule: Schedule.spaced("1 second"), times: 3 });`,
      `${S}Effect.repeat(round, { until: (done) => done });`,
      `${S}Effect.repeat(round, Schedule.recurs(3));`,
    ],
  },
  "no-effect-promise": {
    bad: [`${E}Effect.promise(() => old());`],
    good: [`${E}Effect.tryPromise({ try: old, catch: (cause) => new Lost({ cause }) });`],
  },
  "no-endless-retry": {
    bad: [
      `${E}Effect.retry(work, {});`,
      `${S}work.pipe(Effect.retry(Schedule.exponential("1 second")));`,
      `${S}const often = Schedule.spaced("1 second");\nEffect.retry(work, { schedule: often });`,
      `${E}work.pipe(Effect.timeout("1 second"), Effect.retry({ while: isBusy }));`,
    ],
    good: [
      `${E}work.pipe(Effect.retry({ times: 4 }));`,
      `${S}work.pipe(Effect.retry(Schedule.recurs(4)));`,
      `${S}const often = Schedule.spaced("1 second").pipe(Schedule.upTo("1 minute"));\nEffect.retry(work, often);`,
      `${S}work.pipe(Effect.retry(Schedule.spaced("1 second")), Effect.timeout("10 seconds"));`,
    ],
  },
  "no-json-parse": {
    bad: [
      "JSON.parse(text);",
      "const read = JSON.parse;",
      `${E}Effect.try({ try: () => JSON.parse(text), catch: (cause) => new Lost({ cause }) });`,
    ],
    good: [
      "Result.try({ try: (): unknown => JSON.parse(text), catch: (cause) => cause });",
      "JSON.stringify(value);",
    ],
  },
  "no-or-die": {
    bad: [
      `${E}Effect.orDie(work);`,
      `${E}work.pipe(Effect.orDie);`,
      'import { Layer } from "effect";\nlayer.pipe(Layer.orDie);',
      'import { Stream as St } from "effect";\nSt.orDie(lines);',
      `${E}work.pipe(Effect.catchTag("Broken", Effect.die));`,
      `${E}work.pipe(Effect.catchTag("Broken", (error) => Effect.die(error)));`,
      `${E}work.pipe(Effect.catchTags({ Broken: (error) => Effect.die(new Error("no", { cause: error })) }));`,
      `${E}const crash = (error: Broken) => Effect.die(error);`,
    ],
    good: [
      `${E}Effect.die(new Error("what broke"));`,
      `${E}const read = (id: string) => Effect.die(new Error(id));`,
      `${E}Effect.catchTag(work, "Broken", () => Effect.succeed(1));`,
    ],
  },
  "no-promise-lock": {
    bad: [
      "const last = new Map<string, Promise<void>>();",
      "const last = new Set<Promise<void>>();",
      "type Last = Record<string, { done: Promise<void> }>;",
    ],
    good: [
      "const last = new Map<string, number>();",
      "const read = (): Promise<Set<string>> => ask();",
    ],
  },
  "no-real-clock": {
    bad: [
      "assert.ok(performance.now() - began < 2000);",
      "const took = Date.now() - began;",
      "assert.ok(end - Date.now() > 5);",
      'test("one", () => { vi.useFakeTimers(); });\ntest("two", () => { const took = Date.now() - began; });',
    ],
    good: [
      "const at = Date.now();",
      "const due = Date.now() + 60_000;",
      "vi.useFakeTimers();\nconst took = Date.now() - began;",
      "while (Date.now() - began < 5000) { if (seen()) break; await turn(); }",
    ],
  },
  "no-real-wait": {
    bad: [
      'import { setTimeout } from "node:timers/promises";\nawait setTimeout(50);',
      'import { setTimeout as pause } from "node:timers/promises";\nawait pause(50);',
      // The clock of Vitest does not move this one.
      'import { setTimeout as pause } from "node:timers/promises";\nvi.useFakeTimers();\nawait pause(50);',
      "await new Promise((done) => setTimeout(done, 50));",
      "await new Promise<void>((done) => { setTimeout(done, 50); });",
      'await new Promise((done) => setTimeout(() => done("late"), 50));',
      "await new Promise((done) => setTimeout(() => { done(1); }, 50));",
      // Another test moves its own time, and this one waits.
      'test("one", () => { vi.useFakeTimers(); });\ntest("two", async () => { await new Promise((done) => setTimeout(done, 50)); });',
      'vi.useFakeTimers({ toFake: ["Date"] });\nawait new Promise((done) => setTimeout(done, 50));',
    ],
    good: [
      'import { setTimeout as pause } from "node:timers/promises";\nwhile (!seen()) await pause(5);',
      "for (;;) { if (seen()) break; await new Promise((done) => setTimeout(done, 5)); }",
      'await TestClock.adjust("5 minutes");',
      "vi.useFakeTimers();\nawait new Promise((done) => setTimeout(done, 50));",
      "const stop = setTimeout(() => controller.abort(), 5000);",
      // What a server of the test does late, on purpose.
      "setTimeout(() => response.destroy(), 50);",
      'await Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error("late")), 5000))]);',
      'test("one", async () => { vi.useFakeTimers(); setTimeout(() => stop.abort(), 50); });',
      'describe("all", () => { beforeEach(() => void vi.useFakeTimers()); test("one", async () => { await new Promise((done) => setTimeout(done, 50)); }); });',
      'const slow = () => new Promise((done) => setTimeout(done, 50));\ntest("one", async () => { vi.useFakeTimers(); await slow(); });',
      'vi.useFakeTimers({ toFake: ["setTimeout"] });\nawait new Promise((done) => setTimeout(done, 50));',
    ],
  },
  "no-replaced-modules": {
    bad: [
      'import { mock } from "node:test";\nmock.module("./notes.ts", {});',
      't.mock.module("./notes.ts", {});',
      'vi.mock("./notes.ts");',
      'jest.doMock("./notes.ts");',
    ],
    good: ['t.mock.method(console, "log");', "const fake = vi.fn();"],
  },
  "no-run": {
    bad: [
      `${E}Effect.runPromise(work);`,
      `${E}Effect.runSync(work);`,
      "runtime.runPromise(work);",
      'import { ManagedRuntime } from "effect";\nManagedRuntime.make(layer);',
    ],
    good: ["db.run(text);", "const { run } = runtime;"],
  },
  "no-throw": {
    bad: [
      'throw new Error("no");',
      "throw error;",
      'const error = new Error("no");',
      `${E}Effect.fail(new TypeError("no"));`,
    ],
    good: [
      `${E}Effect.die(new Error("what broke"));`,
      `${E}Effect.dieSync(() => new Error("what broke"));`,
      "new NoteNotFound({ next });",
    ],
  },
  "no-throw-in-rules": {
    bad: ["throw new NotANote();"],
    good: ['throw new Error("a bug");', "Result.fail(new NotANote({}));"],
  },
};
/** What code of a kind may not import. `kind` and the options of the rule, then the code. */
const IMPORTS: readonly (readonly [object, string, RegExp | undefined])[] = [
  [{ kind: "services" }, 'import { z } from "zod";', /Do not use zod/],
  [{ kind: "edge" }, 'import { Hono } from "hono";', /Do not use hono/],
  [{ kind: "views" }, 'import { html } from "hono/html";', undefined],
  [{ kind: "services" }, 'import { HttpClient } from "effect/http";', /unstable/],
  [{ kind: "services" }, 'export { HttpClient } from "effect/http";', /unstable/],
  [{ kind: "services" }, 'const http = await import("effect/http");', /unstable/],
  [{ kind: "services" }, 'import { PgClient } from "@effect/sql-pg";', /unstable/],
  [{ kind: "services", isShared: true }, 'import { HttpClient } from "effect/http";', undefined],
  [{ kind: "edge", isOwnEdge: true }, 'import { HttpRouter } from "effect/http";', undefined],
  [{ kind: "pages" }, 'import { Atom } from "effect/reactivity";', undefined],
  [{ kind: "services" }, 'import { Atom } from "effect/reactivity";', /unstable/],
  [{ kind: "start" }, 'import { NodeRuntime } from "@effect/platform-node";', undefined],
  [{ kind: "start" }, 'import { NodeHttpServer } from "@effect/platform-node";', /unstable/],
  [{ kind: "rules" }, 'import { readFile } from "node:fs/promises";', /belongs in a service/],
  [{ kind: "services" }, 'import { readFile } from "node:fs/promises";', undefined],
  [
    { kind: "actions" },
    'import { Database } from "@miso-agent-stack/database/effect";',
    /belongs in a service/,
  ],
  [
    { kind: "actions" },
    'import { DatabaseBusy } from "@miso-agent-stack/database/effect";',
    undefined,
  ],
  [{ kind: "rules" }, 'import { Effect } from "effect";', /plain function without Effect/],
  [{ kind: "rules" }, 'import * as Effect from "effect/Effect";', /plain function without Effect/],
  [{ kind: "rules" }, 'import { Result, Schema } from "effect";', undefined],
  [
    { kind: "edge" },
    'import { bridge } from "@miso-agent-stack/product/effect";',
    /Return the Effect/,
  ],
  [{ kind: "runtime" }, 'import { bridge } from "@miso-agent-stack/product/effect";', undefined],
  [{ kind: "services" }, 'import { env } from "node:process";', /Read it with `Config`/],
  [{ kind: "settings" }, 'import { env } from "node:process";', undefined],
  // A file without a line in the map.
  [{}, 'import { HttpClient } from "effect/http";', /unstable/],
];

interface Found {
  readonly code: string;
  readonly message: string;
}
/** What the linter finds in each file. */
const found = new Map<string, readonly Found[]>();
const files = new Map<string, string>([
  ...Object.entries(CASES).flatMap(([rule, { bad, good }]) => [
    ...bad.map((code, index): [string, string] => [`${rule}/bad-${index}.ts`, code]),
    ...good.map((code, index): [string, string] => [`${rule}/good-${index}.ts`, code]),
  ]),
  // An eval may say how long an answer takes.
  ["no-real-clock/evals/speed.ts", "const took = performance.now() - began;"],
  ...IMPORTS.map(([, code], index): [string, string] => [`imports/${index}.ts`, code]),
]);
before(() => {
  const folder = mkdtempSync(join(tmpdir(), "kit-lint-"));
  try {
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    };
    for (const [path, code] of files) write(path, `${code}\n`);
    write(
      ".oxlintrc.json",
      JSON.stringify({
        plugins: [],
        jsPlugins: [join(here, "scripts/lint/plugin.ts")],
        categories: { correctness: "off" },
        overrides: [
          ...Object.keys(CASES).map((rule) => ({
            files: [`${rule}/**`],
            rules: { [`kit/${rule}`]: "error" },
          })),
          ...IMPORTS.map(([options], index) => ({
            files: [`imports/${index}.ts`],
            rules: { "kit/imports": ["error", options] },
          })),
        ],
      }),
    );
    const { stdout, stderr } = spawnSync(
      join(here, "node_modules/.bin/oxlint"),
      ["--format", "json", "."],
      { cwd: folder, encoding: "utf8" },
    );
    assert.ok(stdout.startsWith("{"), stdout + stderr);
    const said: {
      number_of_files: number;
      diagnostics: readonly (Found & { filename: string })[];
    } = JSON.parse(stdout);
    // A file that was left out would look like good code.
    assert.equal(said.number_of_files, files.size);
    for (const path of files.keys())
      found.set(
        path,
        said.diagnostics.filter(({ filename }) => filename === path),
      );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("each rule of our own has code that it refuses and code that it lets through", () => {
  assert.deepEqual([...Object.keys(CASES), "imports"].sort(), Object.keys(rules).sort());
  for (const [rule, { bad, good }] of Object.entries(CASES))
    assert.ok(bad.length && good.length, rule);
});
for (const rule of Object.keys(CASES))
  test(`kit/${rule}`, () => {
    for (const [path, code] of files)
      if (path.startsWith(`${rule}/`)) {
        const codes = [...new Set(found.get(path)?.map((each) => each.code))];
        assert.deepEqual(codes, path.includes("/bad-") ? [`kit(${rule})`] : [], code);
      }
  });
test("kit/imports", () => {
  for (const [index, [options, code, expected]] of IMPORTS.entries()) {
    const says = (found.get(`imports/${index}.ts`) ?? []).map((each) => each.message).join("\n");
    if (expected) assert.match(says, expected, JSON.stringify([options, code]));
    else assert.equal(says, "", JSON.stringify([options, code]));
  }
});
test("every message says what to write instead", () => {
  for (const [path, all] of found)
    for (const { message } of all)
      assert.match(message, /`[^`]+`|@miso-agent-stack|docs\/effect\.md|belongs in/, path);
});

interface Top {
  readonly rules: Readonly<Record<string, unknown>>;
}
const top: Top = JSON.parse(
  readFileSync(join(here, ".oxlintrc.json"), "utf8").replace(/^\s*\/\/.*$/gm, ""),
);
test("every rule about Effect is an error or off, and a new version brings none unseen", () => {
  const schema = readFileSync(join(here, "node_modules/@effect/tsgo/oxlint-schema.json"), "utf8");
  const all = [...new Set(schema.match(/effecttsgo\/[a-z0-9-]+/g))].sort();
  assert.ok(all.length > 100);
  const listed = Object.keys(top.rules).filter((rule) => rule.startsWith("effecttsgo/"));
  assert.deepEqual(listed.sort(), all);
});
test("a rule is an error or it is off, and each of ours is listed", () => {
  for (const [rule, level] of Object.entries(top.rules))
    assert.ok(["error", "off"].includes(String([level].flat()[0])), rule);
  const ours = Object.keys(top.rules).filter((rule) => rule.startsWith("kit/"));
  assert.deepEqual(
    ours.sort(),
    Object.keys(rules)
      .map((rule) => `kit/${rule}`)
      .sort(),
  );
});

test("a package of a product that wraps `effect/http` may import it, and keeps all other rules", () => {
  assert.deepEqual(wrappingIn("products/access"), ["packages/client/"]);
  assert.deepEqual(wrappingIn("products/crm"), []);
  const rules = { "kit/imports": "error", "kit/no-throw": "error" } as const;
  const settings = { "jsx-a11y": { attributes: { for: ["for", "htmlFor"] } } };
  const places = {
    map: ["packages/client/src/", "packages/core/src/"].map((path) => ({ path, kind: "services" })),
    ...{ old: [], plain: [], isPlain: () => false, skip: [], shared: [] },
  };
  const made = (wrapping: readonly string[]) =>
    settingsFor({ rules, settings }, { ...places, wrapping }, {}, false);
  const said = JSON.stringify(made(["packages/client/"]).overrides);
  assert.match(
    said,
    /"packages\/client\/src\/\*\*"[^{]*\{[^{]*\{"kind":"services","isShared":true\}/,
  );
  assert.doesNotMatch(JSON.stringify(made([])), /isShared/);
  for (const folder of ["client", "core"]) {
    const loose = looseAt({ rules }, made(["packages/client/"]), `packages/${folder}/src/a.ts`);
    assert.ok(!loose.includes("kit/no-throw"), folder);
  }
  // The linter does not take over the settings of the file that another one extends.
  assert.deepEqual(made([]).settings, settings);
});
test("a rule that gets weaker at the top is seen, and one that gets stricter is not", () => {
  const tests = { files: ["**/tests/**"], rules: { b: "off", c: "error" } } as const;
  const before = { rules: { a: "error", b: "error", c: "off", d: ["error", { max: 1 }] } } as const;
  const main = { ...before, categories: { correctness: "error" }, overrides: [tests] } as const;
  assert.deepEqual(loosened(main, { ...main, rules: { ...main.rules, c: "error", e: "off" } }), []);
  const weaker = {
    categories: {},
    rules: { a: "off", b: "error", c: "off", d: ["error", { max: 9 }] },
    overrides: [
      { files: ["**/tests/**"], rules: { b: "off" } },
      { files: ["src/**"], rules: { b: "off" } },
    ],
  } as const;
  assert.deepEqual(loosened(main, weaker), [
    ...["correctness", "a", "d"],
    ...["c in **/tests/**", "b in src/**"],
  ]);
});
