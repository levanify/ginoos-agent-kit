import { chromium } from "playwright";
import { readPeople } from "@agent-access/client";
import { serve } from "@hono/node-server";
import { createVideo, peopleOf } from "../src/server.ts";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { unzipSync } from "fflate";

const temp = await mkdtemp(join(tmpdir(), "studio-browser-"));
const artifacts = process.env.ARTIFACTS || temp;
let service;
const server = serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => service.app.fetch(req) });
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const OWNER_KEY = randomUUID();
const people = readPeople({ OWNER_KEY }, peopleOf(origin));
service = createVideo({ origin, people, database: join(temp, "db") });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1420, height: 900 } });
page.setDefaultTimeout(12000);
const errors = [];
page.on("pageerror", (e) => {
  errors.push(e.message);
  console.error("page error", e.message);
});
page.on("console", (m) => {
  if (m.type() === "error") console.error(m.text().slice(0, 250));
});
page.on("response", (r) => {
  if (r.status() >= 400) console.log(r.status(), r.url());
});
const click = (selector) => page.locator(selector).click();
const snap = (name) => page.screenshot({ path: join(artifacts, name + ".png") });
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", ...args]);
try {
  await page.goto(origin + "/studio");
  await page.fill("input[name=key]", OWNER_KEY);
  await click("button[type=submit]");
  await page.waitForSelector("#example");
  await click("#example");
  await page.waitForSelector("hyperframes-player");
  await page.waitForTimeout(2100);
  await snap("studio");
  console.log(
    "Preview",
    await page.evaluate(() => {
      const p = document.querySelector("hyperframes-player");
      return [p.duration, p.currentTime, p.iframeElement?.contentDocument?.body?.innerText.slice(0, 70)];
    }),
  );
  await click("#play");
  await page.waitForTimeout(1000);
  await click("#play");
  assert.notEqual(await page.innerText("#time"), "00:00:00");
  await click('[data-tab="comments"]');
  await page.fill("#note", "Hold the first shot a little longer.");
  await click("#comment button");
  await page.getByText("Hold the first shot a little longer.").waitFor();
  await click('[data-tab="inspector"]');
  await page.fill('[name="seconds"]', "2");
  await click("#inspector button");
  await page.locator("#saved", { hasText: "r2" }).waitFor();
  await click('[data-tab="history"]');
  await page.getByText("Restore as new revision").waitFor();
  await click('[data-tab="inspector"]');
  const wav = join(temp, "theme.wav"),
    mp4 = join(temp, "footage.mp4");
  ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:a", "pcm_s16le", wav);
  ffmpeg(
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=640x360:rate=24:duration=3",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=880:duration=3",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    mp4,
  );
  await page.setInputFiles("#upload", [mp4, wav]);
  await page.locator("#assets .asset").nth(1).waitFor();
  await page.locator("#assets .asset").first().click();
  await page.locator("#saved", { hasText: "r3" }).waitFor();
  await page.locator('[name="effect"]').selectOption("noir");
  await page.fill('[name="trim"]', "0.5");
  await page.fill('[name="seconds"]', "2");
  await click("#inspector button");
  await page.locator("#saved", { hasText: "r4" }).waitFor();
  await page.getByText("＋ Voiceover", { exact: true }).last().click();
  await page.locator("#saved", { hasText: "r5" }).waitFor();
  await page.waitForTimeout(1400);
  await snap("studio-media");
  await page.locator(".lane.scenes button").first().click();
  await page.getByText("＋ Layer", { exact: true }).click();
  await page.locator("#saved", { hasText: "r6" }).waitFor();
  await page.waitForTimeout(1400);
  await snap("studio-layer");
  await page.setInputFiles("#subtitleFile", {
    name: "speech.srt",
    mimeType: "text/plain",
    buffer: Buffer.from("1\n00:00:02,100 --> 00:00:03,950\nA first draft\n"),
  });
  await page.locator(".lane.subtitles button").click();
  await page.fill('[name="text"]', "Revised words");
  await click("#inspector button");
  await page.locator("#saved", { hasText: "r8" }).waitFor();
  const savedSubs = page.waitForEvent("download");
  await click("#saveSubs");
  assert.match(await readFile(await (await savedSubs).path(), "utf8"), /Revised words/);
  const zipPromise = page.waitForEvent("download");
  await click("#source");
  const zip = unzipSync(await readFile(await (await zipPromise).path()));
  assert.ok(zip["index.html"] && zip["timeline.json"] && zip["shape.js"] && zip["three.core.js"]);
  assert.ok(zip["captions.srt"]);
  assert.equal(JSON.parse(new TextDecoder().decode(zip["timeline.json"])).audio[0].kind, "voiceover");
  console.log("Source bundle", Object.keys(zip).length);
  if (!process.env.SKIP_RENDER) {
    await click("#export");
    await page.locator("#export", { hasText: "Download MP4" }).waitFor({ timeout: 180000 });
    const result = page.waitForEvent("download");
    await click("#export");
    const out = join(artifacts, "studio.mp4");
    await (await result).saveAs(out);
    const streams = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_name,width,height,nb_frames,duration",
        "-of",
        "json",
        out,
      ]),
    ).streams;
    console.log("Streams", streams);
    assert.ok(
      streams.some(
        (s) => s.codec_name === "h264" && s.width === 1280 && s.height === 720 && +s.nb_frames === 240,
      ),
    );
    assert.ok(streams.some((s) => s.codec_name === "aac"));
    const samples = ffmpeg(
      "-ss",
      "8.2",
      "-i",
      out,
      "-t",
      "1",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-f",
      "s16le",
      "-",
    );
    for (const hz of [440, 880]) {
      let x = 0,
        y = 0;
      for (let j = 0; j < samples.length / 2; j++) {
        const phase = (2 * Math.PI * j * hz) / 16000,
          s = samples.readInt16LE(j * 2);
        x += Math.sin(phase) * s;
        y += Math.cos(phase) * s;
      }
      const level = (Math.hypot(x, y) * 4) / samples.length;
      console.log(hz, "Hz amplitude", level);
      assert.ok(level > 300);
    }
    const inset = ffmpeg(
      "-ss",
      "1",
      "-i",
      out,
      "-frames:v",
      "1",
      "-vf",
      "crop=300:140:850:65,scale=60:28",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    );
    assert.ok(Math.max(...inset) > 210 && Math.min(...inset) < 30, "Picture-in-picture is visible");
    const pixels = ffmpeg(
      "-ss",
      "9",
      "-i",
      out,
      "-frames:v",
      "1",
      "-vf",
      "scale=80:45",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    );
    let saturation = 0;
    for (let i = 0; i < pixels.length; i += 3) saturation += Math.abs(pixels[i] - pixels[i + 1]);
    assert.ok(
      saturation / (pixels.length / 3) < 6 && Math.max(...pixels) - Math.min(...pixels) > 120,
      "Noir footage",
    );
  }
  assert.deepEqual(errors, []);
  console.log("Studio browser checks passed");
} finally {
  console.log(
    "Status",
    await page
      .locator("#status")
      .textContent({ timeout: 800 })
      .catch(() => ""),
  );
  await snap("last");
  await browser.close();
  server.close();
  server.closeAllConnections();
  service.close();
  await rm(temp, { recursive: true, force: true });
}
