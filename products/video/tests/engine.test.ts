/** The rules of a cut: what it can hold, and that no edit loses or invents anything. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result, Schema } from "effect";
import * as fc from "fast-check";
import * as engine from "../src/engine.ts";
import { parseCaptions, serializeCaptions } from "../src/subtitles.ts";
import { made, openStore, takes } from "./services.ts";
import { actor, atEnd, database, has, must, NIGHT } from "./support.ts";

const many = { numRuns: NIGHT ? 20_000 : 500 };
const ID = "5f0a3c52-6f0e-4d0c-9a53-0a2b1c3d4e5f";
const OTHER = "0b8f6d1e-3c1a-4a55-8b4e-7a1d2c3b4a5f";
const updated = "2026-12-30T12:00:00.000Z";
const text = { text: "Opening", seconds: 3 };
const scenes = [text];
const left = { track: "audio", index: 0, start: 0, seconds: 1, over: [1] };

type SchemaName = {
  [Name in keyof typeof engine]: (typeof engine)[Name] extends Schema.Constraint ? Name : never;
}[keyof typeof engine];
/** For each part: values that it takes, and values just outside of what it takes. */
const parts: Record<SchemaName, { takes: unknown[]; refuses: unknown[] }> = {
  videoId: { takes: [ID], refuses: ["", "../x", 1] },
  revision: { takes: [1, 99], refuses: [0, -1, 1.5, "1"] },
  title: { takes: ["A", " A ", "x".repeat(120)], refuses: ["", "  ", "x".repeat(121)] },
  scene: {
    takes: [
      text,
      { ...text, transition: "fade", background: "#000000", color: "#ABCDEF" },
      { shape: "knot", seconds: 0.125, turns: -8 },
      { asset: ID, seconds: 180, trim: 3600, volume: 0, fit: "cover", effect: "noir", brightness: 2 },
    ],
    refuses: [
      { ...text, seconds: 0.1 },
      { ...text, seconds: 181 },
      { ...text, text: "line\nline" },
      { ...text, text: "x".repeat(81) },
      { ...text, background: "red;}</style>" },
      { ...text, background: "#000000;}</style>" },
      { ...text, color: "x#000000" },
      { ...text, onclick: "alert(1)" },
      { shape: "cube", seconds: 1 },
      { asset: ID, seconds: 1, brightness: 0 },
      { asset: "https://example.com/a.mp4", seconds: 1 },
    ],
  },
  soundtrack: {
    takes: [{ asset: ID, start: 0, seconds: 1, kind: "effects", volume: 1, fadeIn: 0.5 }],
    refuses: [
      { asset: ID, start: -1, seconds: 1 },
      { asset: ID, start: 0, seconds: 1, volume: 1.1 },
      { asset: ID, seconds: 1 },
    ],
  },
  overlay: {
    takes: [
      { text: "Act I", start: 0, seconds: 2, size: 18, position: "top" },
      { asset: ID, start: 1, seconds: 2, x: 0, y: 95, width: 5, opacity: 0 },
    ],
    refuses: [
      { text: "Act I", start: 0, seconds: 2, size: 200 },
      { asset: ID, start: 1, seconds: 2, width: 101 },
    ],
  },
  timeline: { takes: [scenes, Array(48).fill(text)], refuses: [[], Array(49).fill(text)] },
  cue: {
    takes: [{ start: 0, seconds: 1, text: "Hello" }],
    refuses: [
      { start: 0, seconds: 1, text: "x".repeat(121) },
      { start: 0, seconds: 1, text: "two\nlines" },
    ],
  },
  cut: { takes: [{ title: "A", scenes }], refuses: [{ title: "A" }, { title: "A", scenes, id: ID }] },
  afterCut: {
    takes: [
      { title: "A", scenes, id: ID, revision: 1, updated },
      { title: "A", scenes, id: ID, revision: 1, updated, misplaced: [left] },
    ],
    refuses: [
      { title: "A", scenes, id: ID, revision: 1, updated, misplaced: [{ ...left, track: "scenes" }] },
      { title: "A", scenes, id: ID, revision: 1 },
    ],
  },
  video: {
    takes: [{ title: "A", scenes, id: ID, revision: 1, updated }],
    refuses: [{ title: "A", scenes, id: ID, revision: 1, updated: "today" }],
  },
  summary: { takes: [{ id: ID, title: "A", revision: 1, updated }], refuses: [{ id: ID, title: "A" }] },
  media: {
    takes: [{ id: ID, name: "a.wav", type: "audio/wav", duration: 1, hasAudio: true, bytes: 1 }],
    refuses: [{ id: ID, name: "a.gif", type: "image/gif", duration: 1, hasAudio: true, bytes: 1 }],
  },
  comment: {
    takes: [{ id: ID, revision: 1, at: 0.5, author: "Alice", body: "Too long?" }],
    refuses: [{ id: ID, revision: 1, at: 0.5, author: "Alice" }],
  },
  savedVersion: { takes: [{ revision: 1, author: "Alice", updated }], refuses: [{ revision: 1, updated }] },
  operation: {
    takes: [
      { op: "split", index: 0, at: 1 },
      { op: "move", index: 0, to: 1 },
      { op: "insert", index: 0, scene: text },
    ],
    refuses: [
      { op: "split", index: 0 },
      { op: "move", index: -1, to: 1 },
      { op: "wipe", index: 0 },
    ],
  },
};
const schemas = new Map<string, Schema.ConstraintDecoder<unknown>>(
  Object.entries(engine).flatMap(([name, value]) => (Schema.isSchema(value) ? [[name, value]] : [])),
);
for (const [name, { takes: right, refuses }] of Object.entries(parts))
  test(`${name} takes what a cut can hold and refuses the rest`, () => {
    const schema = must(schemas.get(name));
    for (const value of right) assert.ok(takes(schema, value), JSON.stringify(value));
    for (const value of refuses) assert.ok(!takes(schema, value), JSON.stringify(value));
  });

test("tracks that are left out are empty, and at most so many clips fit", () => {
  const all = Schema.Struct(engine.tracks);
  has(made(all, { scenes }), { subtitles: [], audio: [], overlays: [] });
  const cue = { start: 0, seconds: 1, text: "Hi" };
  const sound = { asset: ID, start: 0, seconds: 1 };
  for (const [track, clip, most] of [
    ["subtitles", cue, 150],
    ["overlays", cue, 32],
    ["audio", sound, 12],
  ] as const) {
    assert.ok(takes(all, { scenes, [track]: Array(most).fill(clip) }), track);
    assert.ok(!takes(all, { scenes, [track]: Array(most + 1).fill(clip) }), track);
  }
});

test("a refusal says what kind it is, and a caller can tell a conflict from a mistake", () => {
  assert.throws(
    () => {
      throw engine.changed();
    },
    { status: 409, refused: "changed_since" },
  );
  assert.throws(() => engine.invalid("Too long."), { status: 400, refused: "invalid", message: "Too long." });
  const refusal = new engine.Refusal(403, "not_allowed", "No.");
  assert.ok(refusal instanceof Error);
  assert.deepEqual([refusal.status, refusal.refused, refusal.message], [403, "not_allowed", "No."]);
});

const footage = made(engine.media, must(parts.media.takes[0]));
const clip = { ...footage, type: "video/mp4", duration: 10 } as const;
test("a cut can only use media of its project, inside of the file and of the timeline", () => {
  const check = (given: object, assets = [clip, { ...footage, id: OTHER }]) =>
    engine.validateCut(made(engine.cut, { title: "A", scenes, ...given }), assets);
  const shot = { asset: ID, seconds: 3 };
  const sound = { asset: OTHER, start: 0, seconds: 1 };
  const layer = { asset: ID, start: 0, seconds: 1, x: 0, y: 0, width: 50 };
  const cue = (start: number, seconds: number) => ({ start, seconds, text: "Hi" });
  for (const right of [
    { scenes: [{ ...shot, trim: 7 }] },
    { audio: [{ ...sound, fadeIn: 0.5, fadeOut: 0.5 }] },
    { overlays: [{ ...layer, x: 50, y: 50 }] },
    { subtitles: [cue(0, 1), cue(1, 2)] },
    { scenes: Array(3).fill({ ...text, seconds: 60 }) },
  ])
    assert.doesNotThrow(() => check(right), JSON.stringify(right));
  for (const wrong of [
    { scenes: [{ ...shot, trim: 7.1 }] },
    { scenes: [{ ...shot, asset: OTHER, seconds: 1 }] },
    { scenes: [{ ...shot, asset: crypto.randomUUID() }] },
    { scenes: [...Array(3).fill({ ...text, seconds: 60 }), text] },
    { audio: [{ ...sound, start: 2.5 }] },
    { audio: [{ ...sound, fadeIn: 0.6, fadeOut: 0.5 }] },
    { audio: [{ ...sound, seconds: 2 }] },
    { overlays: [{ ...layer, x: 51 }] },
    { overlays: [{ ...layer, y: 51 }] },
    { overlays: [{ ...layer, asset: OTHER }] },
    { overlays: [{ ...cue(2.5, 1) }] },
    { subtitles: [cue(1, 2), cue(0, 1)] },
    { subtitles: [cue(0, 1.5), cue(1, 1)] },
    { subtitles: [cue(2.5, 1)] },
  ])
    assert.throws(() => check(wrong), { status: 400 }, JSON.stringify(wrong));
  assert.throws(() => check({ audio: [sound] }, [{ ...footage, id: OTHER, hasAudio: false }]), {
    status: 400,
  });
});

/** Lengths that add up exactly, so that a difference is a mistake and not a rounding. */
const seconds = fc.integer({ min: 1, max: 32 }).map((n) => n / 8);
const shots = fc
  .oneof(
    fc.record({ text: fc.constantFrom("One", "Two", "Three"), seconds }),
    fc.record({ shape: fc.constantFrom("knot", "torus"), seconds, turns: fc.integer({ min: -8, max: 8 }) }),
    fc.record({ asset: fc.constant(ID), seconds, trim: fc.integer({ min: 0, max: 6 }) }),
  )
  .map((shot) => made(engine.scene, shot));
const index = fc.nat({ max: 7 });
const change = fc
  .oneof(
    fc.record({ op: fc.constant("replace"), index, scene: shots }),
    fc.record({ op: fc.constant("insert"), index, scene: shots }),
    fc.record({ op: fc.constant("remove"), index }),
    fc.record({ op: fc.constant("move"), index, to: index }),
    fc.record({ op: fc.constant("split"), index, at: seconds }),
  )
  .map((op) => made(engine.operation, op));
const video = fc
  .array(shots, { minLength: 1, maxLength: 6 })
  .map((scenes) => made(engine.video, { title: "A", id: ID, revision: 1, updated, scenes }));
type Operation = typeof engine.operation.Type;

/** What takes one operation back, for somebody who knows the shots from before it. */
function undo(before: engine.Video["scenes"], operation: Operation): Operation[] {
  const { index } = operation;
  const old = before[index];
  if (operation.op === "insert") return [{ op: "remove", index }];
  assert.ok(old);
  if (operation.op === "remove") return [{ op: "insert", index, scene: old }];
  if (operation.op === "move") return [{ op: "move", index: operation.to, to: index }];
  if (operation.op === "replace") return [{ op: "replace", index, scene: old }];
  return [
    { op: "remove", index },
    { op: "replace", index, scene: old },
  ];
}

test("each cut operation does what it says, and can be taken back", async () => {
  let done = 0;
  await fc.assert(
    fc.property(video, change, (before, operation) => {
      const untouched = structuredClone(before);
      let after: engine.Video["scenes"];
      try {
        after = engine.applyOperations(before, [operation]).scenes;
      } catch (error) {
        assert.ok(error instanceof engine.Refusal && error.status === 400, String(error));
        return;
      } finally {
        assert.deepEqual(before, untouched, "It changed what it was given");
      }
      done++;
      const { index, op } = operation;
      const added = { insert: 1, split: 1, remove: -1, move: 0, replace: 0 }[op];
      assert.equal(after.length, before.scenes.length + added);
      if (op === "insert" || op === "replace") assert.deepEqual(after[index], operation.scene);
      if (op === "move") assert.deepEqual(after[operation.to], before.scenes[index]);
      if (op === "move" || op === "split") {
        const length = (scenes: typeof after) => engine.duration({ ...before, scenes });
        assert.equal(length(after), length(before.scenes));
      }
      if (op === "split") {
        const [first, second] = [must(after[index]), must(after[index + 1])];
        assert.equal(first.seconds, operation.at);
        if ("asset" in first && "asset" in second) assert.equal(second.trim, first.trim + first.seconds);
      }
      const back = engine.applyOperations({ ...before, scenes: after }, undo(before.scenes, operation));
      assert.deepEqual(back.scenes, before.scenes);
    }),
    many,
  );
  assert.ok(done > many.numRuns / 4, "Most operations were refused, so this shows little");
});

test("a film of the greatest length can be split anywhere", async () => {
  const whole = { ...text, seconds: 180 };
  const film = made(engine.video, { title: "A", id: ID, revision: 1, updated, scenes: [whole] });
  const split = fc.record({ index, at: fc.integer({ min: 125, max: 90_000 }).map((ms) => ms / 1000) });
  await fc.assert(
    fc.property(fc.array(split), (splits) => {
      let now = film;
      for (const { index, at } of splits)
        if ((now.scenes[index]?.seconds ?? 0) - at > 0.125)
          now = engine.applyOperations(now, [{ op: "split", index, at }]);
      engine.validateCut(now, []);
    }),
    many,
  );
  const longer = { ...film, scenes: [...film.scenes, made(engine.scene, { ...text, seconds: 0.125 })] };
  assert.throws(() => engine.validateCut(longer, []), { status: 400 });
});

test("operations sent together do the same as one after another, or nothing at all", async () => {
  await fc.assert(
    fc.property(video, fc.array(change, { maxLength: 5 }), (before, operations) => {
      const attempt = <T>(work: () => T) => {
        try {
          return work();
        } catch (error) {
          assert.ok(error instanceof engine.Refusal);
          return "refused";
        }
      };
      assert.deepEqual(
        attempt(() => engine.applyOperations(before, operations)),
        attempt(() => operations.reduce((now, one) => engine.applyOperations(now, [one]), before)),
      );
    }),
    many,
  );
});

test("cuts that are sent twice happen once, and any revision can be restored", async (t) => {
  const store = await openStore({ database: await database(t) });
  atEnd(t, () => store.close());
  const alice = actor("Alice");
  await fc.assert(
    fc.asyncProperty(
      video,
      fc.array(fc.array(change, { minLength: 1, maxLength: 3 }), { maxLength: 6 }),
      async (v, cuts) => {
        const { id } = await store.create(alice, made(engine.cut, { title: "Shared", scenes }));
        await store.add(alice, id, { ...clip, id: crypto.randomUUID() }, Uint8Array.of(1));
        const media = must((await store.assets(alice, id))[0]).id;
        const own = <T extends object>(shot: T) => ("asset" in shot ? { ...shot, asset: media } : shot);
        const revisions = [await store.read(alice, id)];
        /** `change` is what to do with the cut, or the revision to restore. */
        const saved = (revision: number, change: Parameters<typeof store.edit>[3] | number) =>
          typeof change === "number"
            ? store.restore(alice, id, revision, change)
            : store.edit(alice, id, revision, change);
        const save = async (change: Parameters<typeof store.edit>[3] | number) => {
          const { revision } = must(revisions.at(-1));
          try {
            revisions.push(await saved(revision, change));
          } catch (error) {
            assert.ok(error instanceof Error && "status" in error && error.status === 400, String(error));
            assert.deepEqual(
              await store.read(alice, id),
              revisions.at(-1),
              "A refused cut changed something",
            );
            return;
          }
          await assert.rejects(saved(revision, change), { status: 409 }, "Sent again");
          assert.deepEqual(await store.read(alice, id), revisions.at(-1));
        };
        await save((now) => ({ ...now, scenes: v.scenes.map(own) }));
        for (const operations of cuts)
          await save((now) => {
            const next = engine.applyOperations(now, operations);
            return { ...next, scenes: next.scenes.map(own) };
          });
        for (const old of revisions.slice()) {
          assert.deepEqual(await store.past(alice, id, old.revision), old, "History changed");
          await save(old.revision);
          const { id: _, revision, updated, ...content } = must(revisions.at(-1));
          const { id: __, revision: ___, updated: ____, ...was } = old;
          assert.deepEqual(content, was, `Restored ${old.revision} as ${revision} at ${updated}`);
        }
      },
    ),
    { numRuns: NIGHT ? 2000 : 60 },
  );
});

const captionsOf = (text: string) => Result.getOrThrow(parseCaptions(text));
test("captions keep their words and times through SRT and WebVTT", async () => {
  const words = fc
    .string({ unit: "grapheme", minLength: 1, maxLength: 40 })
    .filter((text) => takes(engine.cue, { start: 0, seconds: 1, text }))
    .map((text) => text.trim());
  const cues = fc
    .array(fc.tuple(fc.nat({ max: 20_000 }), fc.integer({ min: 125, max: 9_000 }), words), {
      minLength: 1,
      maxLength: 8,
    })
    .map((all) => {
      let at = 0;
      return all.map(([gap, length, text]) => {
        const cue = { start: (at + gap) / 1000, seconds: length / 1000, text };
        at += gap + length;
        return cue;
      });
    });
  await fc.assert(
    fc.property(cues, fc.constantFrom("srt", "vtt"), (cues, format) => {
      const again = captionsOf(serializeCaptions(cues, format));
      assert.deepEqual(again, cues);
      assert.equal(serializeCaptions(again, format), serializeCaptions(cues, format));
    }),
    many,
  );
});

test("WebVTT may have a header, notes and styles, which are no captions", () => {
  const cue = "00:01.000 --> 00:02.000\nHello";
  const hello = [{ start: 1, seconds: 1, text: "Hello" }];
  for (const text of [
    `WEBVTT\n\n${cue}`,
    `WEBVTT\n${cue}`,
    `WEBVTT - Lesson one\nKind: captions\nLanguage: en\n\n${cue}`,
    `WEBVTT\n\nNOTE made by a tool\n\n${cue}\n\nNOTE\nThe end\nof the file`,
    `WEBVTT\r\n\r\nSTYLE\r\n::cue { color: red }\r\n\r\nREGION\r\nid:a\r\n\r\n${cue}`,
    `WEBVTT\n\nNOTE\n${cue}`, // A cue may be called NOTE.
  ])
    assert.deepEqual(captionsOf(text), hello, text);
  for (const text of [
    "WEBVTT",
    "WEBVTT\n\nNOTE nothing else",
    `NOTE in SRT\n\n1\n${cue}`,
    "WEBVTT\n\nNOTES\n\n" + cue,
  ])
    assert.throws(() => captionsOf(text), { status: 400 }, text);
});

test("a cut says which sounds, layers and captions now lie over another shot", () => {
  const shot = (text: string) => ({ text, seconds: 2 });
  const at = (start: number, seconds = 1) => ({ start, seconds, text: "Words" });
  const before = made(engine.video, {
    ...{ id: ID, title: "Test", revision: 1, updated: new Date(0).toISOString() },
    scenes: [shot("A"), shot("B"), shot("C"), shot("D")],
    subtitles: [at(0), at(2), at(3.5), at(5)],
    overlays: [at(4, 2)],
    audio: [{ asset: ID, start: 0, seconds: 6 }],
  });
  const over = (...operations: (typeof engine.operation.Encoded)[]) =>
    engine
      .misplaced(before, made(Schema.Array(engine.operation), operations))
      .map(({ track, index, over }) => `${track} ${index} over ${over}`);

  // B goes. What lay over B or C is over C or D now, and the sound reaches D.
  assert.deepEqual(over({ op: "remove", index: 1 }), [
    ...["subtitles 1 over 1", "subtitles 2 over 1,2", "subtitles 3 over 2"],
    ...["audio 0 over 0,1,2", "overlays 0 over 2"],
  ]);
  assert.deepEqual(over({ op: "remove", index: 3 }), []);
  // A new shot after C moves D, over which nothing lay.
  assert.deepEqual(over({ op: "insert", index: 3, scene: shot("New") }), []);
  assert.deepEqual(over({ op: "move", index: 2, to: 3 }), [
    "subtitles 2 over 1,2",
    "subtitles 3 over 2",
    "audio 0 over 0,1,2",
    "overlays 0 over 2",
  ]);
  // The picture is the same after a split, and a shot that is changed in place stays that shot.
  assert.deepEqual(over({ op: "split", index: 1, at: 1 }), []);
  assert.deepEqual(over({ op: "replace", index: 1, scene: shot("Better words") }), []);
  assert.deepEqual(over({ op: "replace", index: 1, scene: { asset: ID, seconds: 2 } }), [
    ...["subtitles 1 over 1", "subtitles 2 over 1,2", "audio 0 over 0,1,2"],
  ]);
  assert.deepEqual(over({ op: "move", index: 0, to: 1 }, { op: "move", index: 0, to: 1 }), []);
});

test("a cut says which clips start at another moment of their shot, if somebody can see it", () => {
  const cue = { text: "About two", start: 4.5, seconds: 1 };
  const music = { asset: ID, start: 0, seconds: 8 };
  const before = made(engine.video, {
    ...{ id: ID, title: "Test", revision: 1, updated },
    scenes: [
      { text: "One", seconds: 4 },
      { asset: ID, trim: 10, seconds: 4 },
    ],
    subtitles: [cue],
    audio: [music, { ...music, start: 4.5, seconds: 1, kind: "voiceover" }],
  });
  const over = (...operations: (typeof engine.operation.Encoded)[]) =>
    engine
      .misplaced(before, made(Schema.Array(engine.operation), operations))
      .map(({ track, index, over }) => `${track} ${index} over ${over}`);
  const one = (seconds: number) => ({ op: "replace", index: 0, scene: { text: "One", seconds } }) as const;
  const two = (trim: number) =>
    ({ op: "replace", index: 1, scene: { asset: ID, trim, seconds: 4 } }) as const;
  const both = ["subtitles 0 over 1", "audio 1 over 1"];

  for (const seconds of [4.4, 4.1, 3.9, 3])
    assert.deepEqual(over(one(seconds)), both, `One takes ${seconds} s`);
  for (const seconds of [4.04, 4.08, 3.96])
    assert.deepEqual(over(one(seconds)), [], `One takes ${seconds} s`);
  // Other footage under the same words, in a shot that starts when it did.
  assert.deepEqual(over(two(11)), both);
  assert.deepEqual(over(two(10)), []);
  // The first half second of the shot is cut off, once with the rest in its place and once moved up.
  assert.deepEqual(over({ op: "split", index: 1, at: 0.5 }), []);
  assert.deepEqual(over({ op: "split", index: 1, at: 0.5 }, { op: "remove", index: 1 }), both);
  assert.deepEqual(over({ op: "split", index: 1, at: 0.5 }, { op: "remove", index: 1 }, one(4.5)), []);
  // Music that starts with the film belongs to the film.
  assert.deepEqual(over({ op: "split", index: 0, at: 1 }, { op: "remove", index: 0 }), both);
});

test("a cut that is too short for a sound, layer or caption names it", () => {
  const scenes = [{ text: "A", seconds: 2 }];
  const words = { text: "Words", start: 0, seconds: 1 };
  const late = { ...words, start: 1.5 };
  const v = made(engine.cut, { title: "Test", scenes, subtitles: [words, late], overlays: [late, words] });
  assert.throws(() => engine.validateCut(v, []), {
    ...{ status: 400, message: /subtitles 1, overlays 0/ },
  });
});
