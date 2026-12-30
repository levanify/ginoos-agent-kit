/** The examples of the README, as somebody runs them. They render whole films, so this runs at night. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { ffmpeg, folder } from "../support.ts";

const run = (cwd: string, example: string, ...args: string[]) =>
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL(`../../examples/${example}.ts`, import.meta.url)), ...args],
    {
      ...{ cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
    },
  );
/** Codec, size and number of frames of each stream. */
function streams(file: string) {
  const entries = "stream=codec_name,width,height,nb_frames";
  const output = execFileSync("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "json", file]);
  return JSON.parse(output.toString()).streams;
}

test("the demo writes a film with moving shapes and music, and its project", (t) => {
  const out = folder(t);
  run(out, "demo");
  assert.partialDeepStrictEqual(streams(join(out, "demo.mp4")), [
    { codec_name: "h264", width: 1280, height: 720, nb_frames: "216" },
    { codec_name: "aac" },
  ]);
  const frame = (second: string) =>
    execFileSync("ffmpeg", [
      ...["-v", "error", "-ss", second, "-i", join(out, "demo.mp4"), "-frames:v", "1"],
      ...["-vf", "scale=64:36", "-pix_fmt", "gray", "-f", "rawvideo", "-"],
    ]);
  assert.notDeepEqual(frame("1"), frame("1.5"), "The knot turns");
  const project = unzipSync(readFileSync(join(out, "demo.zip")));
  for (const name of ["index.html", "timeline.json", "three.core.js"]) assert.ok(project[name], name);
});

test("the narrated lesson is made of an animation, speech and captions", (t) => {
  const out = join(folder(t), "lesson");
  mkdirSync(out);
  run(out, "pendulums", join(out, "master.mp4"));
  assert.partialDeepStrictEqual(streams(join(out, "master.mp4")), [{ codec_name: "h264", width: 1280 }]);
  const pause = "volume=enable='between(t,4,6)':volume=0";
  writeFileSync(
    join(out, "narration.wav"),
    ffmpeg("sine=frequency=330:duration=21", "-af", pause, "-f", "wav"),
  );
  assert.match(run(out, "narrated", out), /gaps/);
  assert.partialDeepStrictEqual(streams(join(out, "finished.mp4")), [
    { codec_name: "h264", nb_frames: "516" },
    { codec_name: "aac" },
  ]);
  assert.match(readFileSync(join(out, "finished.srt"), "utf8"), /twelve pendulums/);
  assert.ok(unzipSync(readFileSync(join(out, "finished.zip")))["captions.srt"]);
});
