/** What a cut looks like, measured in the browser that renders it. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { compose } from "../../src/composition.ts";
import { video } from "../../src/engine.ts";
import { must } from "../support.ts";
import { openBrowser } from "./support.ts";

type Clip = { text: string; start: number; seconds: number; size?: number };
/** Where the texts are that a viewer sees, from top to bottom. */
async function open(t: TestContext) {
  const page = await (await openBrowser(t)).newPage({ viewport: { width: 1280, height: 720 } });
  return async (overlays: Clip[], subtitles: Clip[]) => {
    const scenes = [{ shape: "knot", seconds: 10 }];
    const id = { id: crypto.randomUUID(), revision: 1, updated: new Date().toISOString() };
    await page.setContent(
      await compose(video.parse({ ...id, title: "Test", scenes, overlays, subtitles }), []),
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
      assert.ok(at(layer.text).bottom <= at(text).top, `${JSON.stringify(at(text))} covers the layer`);
    assert.ok(at(layer.text).top >= 0);
  }
});

test("a text layer stays where it was when no caption is there", async (t) => {
  const place = await open(t);
  const alone = (await place([layer], []))(layer.text);
  assert.equal(alone.bottom, 720 - 64);
  assert.deepEqual((await place([layer], [{ ...caption, start: 4 }]))(layer.text), alone);
});
