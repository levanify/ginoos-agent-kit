/** Code that stays without Effect, with its reason: hooks, pages, and the engine that a worker runs. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  add,
  type Change,
  cases,
  copyOf,
  type Folder,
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
let without: Folder;
describe("Code that stays without Effect", () => {
  before(async () => {
    without = copyOf(main);
    settings(without, ({ map, ...others }) => others);
    without.merge();
    settings(without, (now) => ({ ...now, map: MAP }));
  });
  after(() => without[Symbol.dispose]());
  cases(
    () => without,
    {
      "Effect itself": [
        /src\/hook\.ts:1\s+This file is in `plain`, and this line loads effect\. For types/,
        hook('import { Effect } from "effect";'),
      ],
      "Effect behind another file": [
        /src\/hook\.ts:1\s+.*loads @miso-agent-stack\/product\/effect through src\/note\.ts/,
        hook('import { Note } from "./note.ts";'),
      ],
      "a type that still loads its file": [
        /loads @miso-agent-stack\/product\/effect through src\/note\.ts/,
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
  test("switches the rules off only there", async () => {
    using product = copyOf(without);
    hook()(product);
    product.write("src/other.ts", "export const read = async () => 1;\n");
    line(product, { path: "src/other.ts", kind: "client", holds: "another client file" });
    assert.equal(await product.standard("--write"), "");
    assert.deepEqual(await product.lint(), ["src/other.ts effecttsgo(async-function)"]);
  });
  test("follows the lines inside each other, whatever comes first in the list", async () => {
    using product = copyOf(without);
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
    await product.standard("--write");
    assert.deepEqual(await product.lint(), [
      "src/engine/define/kept/slow.ts effecttsgo(global-timers)",
      "src/engine/define/slow.ts effecttsgo(async-function)",
      "src/engine/define/slow.ts effecttsgo(global-timers)",
      "src/engine/slow.ts effecttsgo(global-timers)",
      "src/hooks/start.ts effecttsgo(async-function)",
      "src/hooks/start.ts effecttsgo(global-timers)",
      "src/hooks/words/slow.ts effecttsgo(global-timers)",
    ]);
  });
  describe("in an engine", () => {
    cases(
      () => without,
      {
        "a service": [
          /rules cannot use src\/notes\.ts/,
          engine('import type { Notes } from "../notes.ts";'),
        ],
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
      using product = copyOf(without);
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
      add("src/engine/store.ts", 'export const x: unknown = JSON.parse("1");')(product);
      assert.equal(await product.standard("--write"), "");
      assert.deepEqual(await product.lint(), [
        "src/engine/store.ts effecttsgo(async-function)",
        "src/engine/store.ts kit(no-json-parse)",
      ]);
    });
    test("holds all other rules, and proves it", async () => {
      using product = copyOf(without);
      engine()(product);
      assert.equal(await product.standard("--write", "--prove"), "");
      assert.deepEqual(await product.lint(), []);
      // Each refused code has a file of its own, so that each is seen by itself.
      const refused: Readonly<Record<string, readonly [code: string, rule: string]>> = {
        fetch: ['export const x = () => fetch("https://example.com");', "effecttsgo(global-fetch)"],
        random: ["export const x = () => Math.random();", "effecttsgo(global-random)"],
        uuid: ["export const x = () => crypto.randomUUID();", "effecttsgo(crypto-random-uuid)"],
        clock: ["export const x = () => Date.now();", "kit(no-clock-in-rules)"],
        setting: ["export const x = process.env.FONT;", "effecttsgo(process-env)"],
        timer: ["export const x = () => setTimeout(() => {}, 1);", "effecttsgo(global-timers)"],
        cast: ['export const x = "x" as never;', "typescript(no-unsafe-type-assertion)"],
        files: ['import "node:fs";', "kit(imports)"],
        effect: [
          'import { Effect } from "effect";\nexport const x = Effect.succeed(1);',
          "kit(imports)",
        ],
        stream: [
          'import { Stream } from "effect";\nexport const x = Stream.empty;',
          "kit(imports)",
        ],
        queue: [
          'import * as Queue from "effect/Queue";\nexport const x = Queue.unbounded;',
          "kit(imports)",
        ],
        platform: [
          'import { NodeServices } from "@effect/platform-node";\nexport const x = NodeServices;',
          "kit(imports)",
        ],
      };
      for (const [name, [code]] of Object.entries(refused))
        product.write(`src/engine/${name}.ts`, `${code}\n`);
      product.write("src/later.ts", "export const read = async () => 1;\n");
      line(product, { path: "src/later.ts", kind: "rules", holds: "a rule that is not in plain" });
      await product.standard("--write");
      const found = await product.lint();
      for (const [name, [, rule]] of Object.entries(refused))
        assert.ok(found.includes(`src/engine/${name}.ts ${rule}`), `${name}: ${found.join("\n")}`);
      assert.ok(found.includes("src/later.ts effecttsgo(async-function)"));
    });
  });
  test("only gets shorter once there is a map", async () => {
    assert.match(await judged(main, hook()), /`plain` only gets shorter/);
    using product = copyOf(main);
    hook()(product);
    product.merge();
    assert.equal(await product.standard("--write"), "");
  });
});
