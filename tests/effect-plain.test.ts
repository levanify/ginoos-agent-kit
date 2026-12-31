/** Code that stays without Effect, with its reason: hooks, pages, and the engine that a worker runs. */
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
/** An engine that a worker runs. It loads each font once, and says itself what is wrong with one. */
const engine =
  (code = ""): Change =>
  (product) => {
    product.write(
      "src/engine/fonts.ts",
      `${code}\nexport class NotAFont extends Error {}\nconst loaded = new Map<string, Promise<string>>();\nexport async function fontOf(name: string) {\n  if (!name) throw new NotAFont("It has no name.");\n  const font = loaded.get(name) ?? new Promise<string>((done) => done(name));\n  loaded.set(name, font);\n  return font;\n}\nexport const told = (text: string) => JSON.parse(text) as unknown;\n`,
    );
    line(product, { path: "src/engine/", kind: "rules", holds: "reads fonts" });
    settings(product, (now) => ({
      ...now,
      plain: { "src/engine/": "runs in a worker that must not load Effect" },
    }));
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
        /src\/hook\.ts\s+Only code of kind `rules`, `client` and `start` can be in `plain`, as a line of the map or a part of one\. It has/,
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
  test("follows the lines inside each other, whatever comes first in the list", async () => {
    await using product = copyOf(without);
    const inside: [string, string][] = [
      ["src/engine/", "rules"],
      ["src/engine/define/", "data"],
      ["src/engine/define/kept/", "rules"],
      ["src/hooks/", "client"],
      ["src/hooks/words/", "rules"],
      ["src/hooks/start.ts", "start"],
    ];
    for (const [path, kind] of inside) {
      line(product, { path, kind, holds: "stands inside another line" });
      product.write(
        path.endsWith(".ts") ? path : `${path}slow.ts`,
        "export const slow = async () => 1;\nexport const wait = () => setTimeout(() => {}, 1);\n",
      );
    }
    const why = "runs in a process without Effect";
    settings(product, (now) => ({
      ...now,
      plain: { "src/hooks/words/": why, "src/hooks/": why, "src/engine/": why },
    }));
    // The patterns find the timers in the rules as well. This is about the type check.
    await product.standard("--write");
    const found = (await product.typecheck()).map((each) => each.replace(/\(.*\((\w+)\)$/, " $1"));
    assert.deepEqual(found.sort(), [
      "src/engine/define/kept/slow.ts globalTimers",
      "src/engine/define/slow.ts asyncFunction",
      "src/engine/define/slow.ts globalTimers",
      "src/engine/slow.ts globalTimers",
      "src/hooks/start.ts asyncFunction",
      "src/hooks/start.ts globalTimers",
      "src/hooks/words/slow.ts globalTimers",
    ]);
  });
  describe("in an engine", () => {
    const refused = (code: string, expected: RegExp): [RegExp, Change] => [expected, engine(code)];
    cases(
      () => without,
      {
        "a clock": refused("export const now = () => Date.now();", /A rule has no clock/),
        "a setting": refused("export const x = process.env.FONT;", /Read it with `Config`/),
        "a timer": refused(
          "export const x = () => setTimeout(() => {}, 1);",
          /Use `Effect\.sleep`/,
        ),
        "a cast": refused('export const x = "x" as never;', /A cast skips the check/),
        "a service": refused(
          'import type { Notes } from "../notes.ts";',
          /rules cannot use src\/notes\.ts/,
        ),
        "files of the computer": refused('import "node:fs";', /node:fs belongs in services/),
        "Effect itself": refused(
          'import { Effect } from "effect";\nexport const x = Effect.succeed(1);',
          /A rule is a plain function without Effect/,
        ),
        "a stream": refused(
          'import { Stream } from "effect";\nexport const x = Stream.empty;',
          /Take only `Schema`, `Result` and other data from it.* In `plain` it may give a promise too/,
        ),
        "a module of its own": refused(
          'import * as Queue from "effect/Queue";\nexport const x = Queue.unbounded;',
          /A rule is a plain function without Effect/,
        ),
        "the platform": refused(
          'import { NodeServices } from "@effect/platform-node";\nexport const x = NodeServices;',
          /A rule is a plain function without Effect/,
        ),
        "a worker that loads Effect through its engine": [
          /src\/worker\.ts:1\s+.*loads .*effect through src\/(engine\/fonts|rules|note)\.ts/,
          all(engine('export { append } from "../rules.ts";'), (product) => {
            product.write(
              "src/worker.ts",
              'import { fontOf } from "./engine/fonts.ts";\nfontOf("a");\n',
            );
            line(product, {
              path: "src/worker.ts",
              kind: "start",
              holds: "a process without Effect",
            });
            settings(product, (now) => ({
              ...now,
              plain: { ...now.plain, "src/worker.ts": "has little memory, and Effect takes much" },
            }));
          }),
        ],
      },
      {
        "a rule that reads with Schema and gives a Result": engine(
          'import { Result, Schema, Struct } from "effect";\nexport const z = Struct.pick;\nexport const x = Schema.decodeUnknownResult(Schema.String);\nexport const y = Result.succeed(1);',
        ),
        "promises, errors of its own and data with Effect beside it": all(engine(), (product) => {
          product.write("src/engine/data.ts", 'export { Note } from "../note.ts";\n');
          line(product, { path: "src/engine/data.ts", kind: "data", holds: "what is stored" });
          product.write("src/engine/index.ts", 'export { fontOf } from "./fonts.ts";\n');
          line(product, { path: "src/engine/index.ts", kind: "index", holds: "what others use" });
          add(
            notes,
            'import { fontOf } from "./engine/fonts.ts";\nexport const font = Effect.tryPromise({ try: () => fontOf("a"), catch: () => new NoteNotFound({ message: "No font.", next: "Take another." }) });',
          )(product);
        }),
      },
    );
    test("leaves what has a line of its own below it as it was", async () => {
      await using product = copyOf(without);
      engine()(product);
      const slow = "export const slow = async () => 1;\n";
      for (const [path, kind] of [
        ["src/engine/store.ts", "services"],
        ["src/engine/editor/", "pages"],
      ] as const)
        line(product, { path, kind, holds: "stands beside the engine" });
      product.write("src/engine/store.ts", slow);
      product.write("src/engine/store.test.ts", slow);
      product.write("src/engine/editor/draw.ts", slow);
      product.write("src/engine/editor/draw.test.ts", slow);
      const { passed, says } = await product.standard("--write");
      assert.ok(passed, says);
      const found = await product.typecheck();
      assert.equal(found.length, 1, found.join("\n"));
      assert.match(found[0] ?? "", /^src\/engine\/store\.ts.*asyncFunction/);
      add("src/engine/store.ts", 'export const x: unknown = JSON.parse("1");')(product);
      assert.match(
        (await product.standard("--write")).says,
        /src\/engine\/store\.ts:\d+\s+Decode it/,
      );
    });
    test("holds all other rules, and proves it", async () => {
      await using product = copyOf(without);
      engine()(product);
      const written = await product.standard("--write");
      assert.ok(written.passed, written.says);
      assert.deepEqual(await product.typecheck(), []);
      const { passed, says } = await product.standard("--prove");
      assert.ok(passed, says);
      product.write(
        "src/engine/more.ts",
        'export const a = () => fetch("https://example.com");\nexport const b = () => Math.random();\nexport const c = () => crypto.randomUUID();\n',
      );
      product.write("src/later.ts", "export const read = async () => 1;\n");
      line(product, { path: "src/later.ts", kind: "rules", holds: "a rule that is not in plain" });
      await product.standard("--write");
      const found = (await product.typecheck()).join("\n");
      for (const each of [
        /more\.ts\(1.*globalFetch/,
        /more\.ts\(2.*globalRandom/,
        /more\.ts\(3.*cryptoRandomUUID/,
        /later\.ts\(1.*asyncFunction/,
      ])
        assert.match(found, each);
    });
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
