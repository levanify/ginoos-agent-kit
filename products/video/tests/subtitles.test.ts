/** Captions that come in and go out as SRT and WebVTT. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import * as fc from "fast-check";
import * as model from "../src/cut.ts";
import { parseCaptions, serializeCaptions } from "../src/subtitles.ts";
import { takes } from "./services.ts";
import { NIGHT } from "./support.ts";

const many = { numRuns: NIGHT ? 20_000 : 500 };
const captionsOf = (text: string) => Result.getOrThrow(parseCaptions(text));
test("captions keep their words and times through SRT and WebVTT", async () => {
  const words = fc
    .string({ unit: "grapheme", minLength: 1, maxLength: 40 })
    .filter((text) => takes(model.cue, { start: 0, seconds: 1, text }))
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
