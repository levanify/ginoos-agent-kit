/** What a cut looks like, measured in the browser that renders it. */
import assert from "node:assert/strict";
import { must } from "@miso-agent-stack/testing";
import { Effect } from "effect";
import * as fc from "fast-check";
import { type TestContext, test } from "vitest";
import { video } from "../../src/cut.ts";
import { compose } from "../../src/film.ts";
import { made } from "../services.ts";
import { runs } from "../support.ts";
import { openBrowser } from "./support.ts";

type Clip = { text: string; start: number; seconds: number; size?: number; position?: string };
/** Where the texts are that a viewer sees, from top to bottom. */
async function open(t: TestContext) {
  const page = await (await openBrowser(t)).newPage({ viewport: { width: 1280, height: 720 } });
  return async (overlays: Clip[], subtitles: Clip[]) => {
    const scenes = [{ shape: "knot", seconds: 10 }];
    const id = { id: crypto.randomUUID(), revision: 1, updated: new Date().toISOString() };
    await page.setContent(
      await Effect.runPromise(
        compose(made(video, { ...id, title: "Test", scenes, overlays, subtitles }), []),
      ),
    );
    const places: Record<string, { top: number; bottom: number }> = {};
    for (const { text } of [...overlays, ...subtitles]) {
      const box = await page.locator("aside span:visible", { hasText: text }).boundingBox();
      const { y, height } = must(box, text);
      places[text] = { top: y, bottom: y + height };
    }
    return (text: string) => must(places[text]);
  };
}
const layer = { text: "Chapter one", start: 0, seconds: 4 };
const caption = { text: "Hello", start: 1, seconds: 1 };

test("a caption does not cover a text layer that is on the screen with it", async (t) => {
  const place = await open(t);
  const words = "Some captions say a lot and need more than one line on the screen, ";
  const long = { text: words.repeat(2).slice(0, 119), start: 2, seconds: 2 };
  for (const captions of [[caption], [long], [caption, long], [long, { ...caption, start: 4 }]]) {
    const at = await place([layer], captions);
    for (const { text } of captions)
      assert.ok(
        at(layer.text).bottom <= at(text).top,
        `${JSON.stringify(at(text))} covers the layer`,
      );
    assert.ok(at(layer.text).top >= 0);
  }
});

test("a text layer stays where it was when no caption is there", async (t) => {
  const place = await open(t);
  const alone = (await place([layer], []))(layer.text);
  assert.equal(alone.bottom, 720 - 64);
  assert.deepEqual((await place([layer], [{ ...caption, start: 4 }]))(layer.text), alone);
});

test("two labels at the same time stand below each other, in the order in which they were given", async (t) => {
  const place = await open(t);
  const time = { start: 0.5, seconds: 3 };
  const labels = [
    { text: "then morning box", ...time },
    { text: "open team", ...time },
  ];
  for (const position of [undefined, "top", "center", "bottom"]) {
    const at = await place(
      labels.map((label) => ({ ...label, ...(position && { position }) })),
      [],
    );
    const [first, second] = [at("then morning box"), at("open team")];
    assert.ok(first.bottom <= second.top, `${position}: ${JSON.stringify([first, second])}`);
    if (position === "top") assert.equal(first.top, 64);
    else if (position === "center") assert.equal(first.top, 720 - second.bottom);
    else assert.equal(second.bottom, 720 - 64);
  }
});

test("captions stay in the lowest row, also when a label above them has ended", async (t) => {
  const place = await open(t);
  const short = { text: "Short", start: 0, seconds: 2 };
  const at = await place([short, layer], [caption, { text: "Later", start: 3, seconds: 1 }]);
  assert.deepEqual([at("Hello").bottom, at("Later").bottom], [720 - 36, 720 - 36]);
  assert.ok(at("Short").bottom <= at(layer.text).top && at(layer.text).bottom <= at("Later").top);
});

test("no two texts at one place cover each other, whenever they come and go", async (t) => {
  const place = await open(t);
  const time = { start: fc.integer({ min: 0, max: 12 }), length: fc.integer({ min: 1, max: 8 }) };
  const label = fc.record({
    ...time,
    size: fc.constantFrom(18, 52),
    position: fc.constantFrom("top", "center", "bottom"),
    words: fc.constantFrom("", " with some more words", " that goes on and on".repeat(3)),
  });
  const cues = fc.array(fc.tuple(fc.nat(4), fc.integer({ min: 1, max: 4 })), { maxLength: 4 });
  await fc.assert(
    fc.asyncProperty(fc.array(label, { maxLength: 5 }), cues, async (labels, gaps) => {
      const overlays = labels.map(({ words, start, length, ...rest }, i) => ({
        ...{ ...rest, text: `Label ${i}${words}`, start: start / 4, seconds: length / 4 },
      }));
      let end = 0;
      const subtitles = gaps.map(([gap, length], i) => {
        const start = end + gap;
        end = start + length;
        return { text: `Caption ${i}`, start: start / 4, seconds: length / 4 };
      });
      const at = await place(overlays, subtitles);
      const all = [...overlays, ...subtitles.map((cue) => ({ ...cue, position: "bottom" }))];
      for (const [i, a] of all.entries())
        for (const b of all.slice(i + 1))
          if (
            a.position === b.position &&
            a.start < b.start + b.seconds &&
            b.start < a.start + a.seconds
          )
            assert.ok(
              at(a.text).bottom <= at(b.text).top || at(b.text).bottom <= at(a.text).top,
              `${a.text} and ${b.text}`,
            );
    }),
    runs(40),
  );
});
