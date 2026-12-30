/** Studio as a person uses it, in a real browser. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { unzipSync } from "fflate";
import type { Locator } from "playwright";
import { folder, has } from "../support.ts";
import { listen, openBrowser } from "./support.ts";

const ffmpeg = (...args: string[]) =>
  execFileSync("ffmpeg", ["-v", "error", ...args], { maxBuffer: 64 * 1024 * 1024 });

/** Signs in and gives the page. Pictures go to `ARTIFACTS`, if it is set. */
async function studio(t: TestContext) {
  const server = await listen(t);
  const browser = await openBrowser(t);
  const page = await browser.newPage({ viewport: { width: 1420, height: 900 } });
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const click = (selector: string) => page.locator(selector).click();
  const saved = (revision: number) => page.locator("#saved", { hasText: `r${revision} · Saved` }).waitFor();
  const status = (text: string | RegExp) => page.locator("#status", { hasText: text }).waitFor();
  const snap = async (name: string) => {
    if (process.env.ARTIFACTS) await page.screenshot({ path: join(process.env.ARTIFACTS, name + ".png") });
  };
  async function download(selector: string) {
    const waiting = page.waitForEvent("download");
    await click(selector);
    return readFile(await (await waiting).path());
  }
  await page.goto(server.origin + "/studio");
  await page.fill("input[name=key]", server.OWNER_KEY);
  await click("button[type=submit]");
  await status("Workspace ready");
  /** The project that is open, as an agent sees it. */
  const project = async () => server.sdk.read(new URL(page.url()).hash.slice(1));
  return { ...server, page, click, saved, status, snap, download, project };
}
/** Drops one thing on another. Chromium does not start a native drag for a synthetic mouse in every version. */
async function drag(from: Locator, to: Locator, clientX: number) {
  const dataTransfer = await from.evaluateHandle((el) => {
    const data = new DataTransfer();
    el.dispatchEvent(new DragEvent("dragstart", { dataTransfer: data, bubbles: true }));
    return data;
  });
  await to.dispatchEvent("drop", { dataTransfer, clientX });
}

test("plays the example, and takes notes, edits and restores", async (t) => {
  const { page, click, saved, snap, project } = await studio(t);
  await click("#example");
  await saved(1);
  await page.waitForFunction(() => document.querySelector("hyperframes-player")?.duration === 10);
  await snap("studio");
  await click("#play");
  await page.waitForFunction(() => document.querySelector("#time")?.textContent !== "00:00:00");
  await click("#play");

  await click('[data-tab="comments"]');
  await page.fill("#note", "Hold the first shot a little longer.");
  await click("#comment button");
  await page.getByText("Hold the first shot a little longer.").waitFor();
  assert.equal(await page.innerText("#count"), "1");
  await page.getByText("Resolve", { exact: true }).click();
  await page.getByText("Reopen", { exact: true }).waitFor();
  assert.equal(await page.innerText("#count"), "");

  await click('[data-tab="inspector"]');
  await page.fill('[name="seconds"]', "2");
  await click("#inspector button");
  await saved(2);
  assert.equal((await project()).scenes[0]?.seconds, 2);
  await click('[data-tab="history"]');
  await page.getByText("Restore as new revision").click();
  await saved(3);
  assert.equal((await project()).scenes[0]?.seconds, 4);
});

test("changes the timeline with buttons, keys and dragging", async (t) => {
  const { page, click, saved, status, project } = await studio(t);
  const shapes = async () =>
    (await project()).scenes.map((s) => ("shape" in s ? s.shape : "text" in s ? s.text : "footage"));
  await click("#example");
  await saved(1);
  const lane = page.locator(".lane.scenes");
  const box = await lane.boundingBox();
  assert.ok(box);
  await drag(lane.locator("button").first(), lane, box.x + box.width - 2);
  await saved(2);
  assert.deepEqual(await shapes(), ["icosahedron", "Forms in motion", "knot"]);

  await lane.locator("button").nth(1).click();
  await click("#duplicate");
  await saved(3);
  assert.deepEqual(await shapes(), ["icosahedron", "Forms in motion", "Forms in motion", "knot"]);
  await click("#remove");
  await saved(4);
  assert.deepEqual(await shapes(), ["icosahedron", "Forms in motion", "knot"]);

  await click("#split");
  await status("Position the playhead inside a shot.");
  await click("#ruler");
  await click("#split");
  await saved(5);
  assert.equal((await project()).scenes.length, 4);

  await page.locator("#title").fill("New name");
  await page.locator("#title").press("Enter");
  await saved(6);
  assert.equal((await project()).title, "New name");

  await click("#addOverlay");
  await saved(7);
  await click("#addCue");
  await saved(8);
  await click("#addCue");
  await status("Move the playhead to a gap between subtitles.");
  await click("#duplicate");
  await saved(9);
  const [first, second] = (await project()).subtitles;
  assert.ok(first && second);
  assert.equal(second.start, first.start + first.seconds);
});

test("a subtitle can go behind the next one, by dragging and by its start", async (t) => {
  const { page, click, saved, project, sdk } = await studio(t);
  await click("#example");
  await saved(1);
  const cue = (text: string, start: number) => ({ text, start, seconds: 1 });
  await sdk.edit((await project()).id, { revision: 1, subtitles: [cue("One", 0), cue("Two", 2)] });
  await saved(2);
  const texts = async () => (await project()).subtitles.map(({ text, start }) => [text, start]);
  const lane = page.locator(".lane.subtitles");
  const box = await lane.boundingBox();
  assert.ok(box);
  await drag(lane.locator("button").first(), lane, box.x + box.width / 2);
  await saved(3);
  assert.deepEqual(await texts(), [
    ["Two", 2],
    ["One", 5],
  ]);
  assert.equal(await page.inputValue('#inspector [name="text"]'), "One", "It stays selected");

  await page.fill('#inspector [name="start"]', "0.5");
  await click("#inspector button");
  await saved(4);
  assert.deepEqual(await texts(), [
    ["One", 0.5],
    ["Two", 2],
  ]);
  assert.equal(await page.inputValue('#inspector [name="text"]'), "One");
});

test("keeps changes that are not applied when an agent saves a newer revision", async (t) => {
  const { page, click, saved, status, project, sdk } = await studio(t);
  await click("#example");
  await saved(1);
  const { id } = await project();
  await page.fill('[name="seconds"]', "2.5");
  await sdk.edit(id, { revision: 1, title: "By an agent" });
  await status("New revision available");
  assert.equal(await page.inputValue('[name="seconds"]'), "2.5");
  await click("#inspector button");
  await status("Read the latest revision");
  assert.equal((await project()).scenes[0]?.seconds, 4, "Nobody's work was overwritten");
  page.once("dialog", (dialog) => void dialog.accept());
  await click("#reload");
  await saved(2);
  assert.equal(await page.inputValue("#title"), "By an agent");
});

test("gives an agent its own token", async (t) => {
  const { page, click, origin } = await studio(t);
  await click("#connect");
  await page.locator("#agents[open]").waitFor();
  assert.equal(await page.inputValue("#endpoint"), origin + "/mcp");
  const headers = { authorization: "Bearer " + (await page.inputValue("#agentKey")) };
  assert.equal((await fetch(origin + "/v1/videos", { headers })).status, 200);
  await click("#done");
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#agentKey")?.value === "");
});

test("mixes imported footage, layers, voice and captions into an MP4", async (t) => {
  const { page, click, saved, snap, status, download } = await studio(t);
  const files = folder(t);
  await click("#example");
  await saved(1);
  await page.fill('[name="seconds"]', "2");
  await click("#inspector button");
  await saved(2);
  const [wav, mp4] = [join(files, "theme.wav"), join(files, "footage.mp4")];
  const footage = ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=3"];
  ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:a", "pcm_s16le", wav);
  ffmpeg(
    ...[...footage, "-f", "lavfi", "-i", "sine=frequency=880:duration=3"],
    ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", mp4],
  );
  await page.setInputFiles("#upload", [mp4, wav]);
  await page.locator("#assets .asset").nth(1).waitFor();
  await page.locator("#assets .asset").first().click();
  await saved(3);
  await page.locator('[name="effect"]').selectOption("noir");
  await page.fill('[name="trim"]', "0.5");
  await page.fill('[name="seconds"]', "2");
  await click("#inspector button");
  await saved(4);
  await page.getByText("＋ Voiceover", { exact: true }).last().click();
  await saved(5);
  await snap("studio-media");
  await page.locator(".lane.scenes button").first().click();
  await page.getByText("＋ Layer", { exact: true }).click();
  await saved(6);
  await snap("studio-layer");
  await page.setInputFiles("#subtitleFile", {
    name: "speech.srt",
    mimeType: "text/plain",
    buffer: Buffer.from("1\n00:00:02,100 --> 00:00:03,950\nA first draft\n"),
  });
  await saved(7);
  await page.locator(".lane.subtitles button").click();
  await page.fill('[name="text"]', "Revised words");
  await click("#inspector button");
  await saved(8);
  assert.match((await download("#saveSubs")).toString(), /Revised words/);

  const zip = unzipSync(await download("#source"));
  for (const name of ["index.html", "shape.js", "three.core.js", "captions.srt"]) assert.ok(zip[name], name);
  assert.equal(JSON.parse(new TextDecoder().decode(zip["timeline.json"])).audio[0].kind, "voiceover");

  await click("#export");
  await page.locator("#export", { hasText: "Download MP4" }).waitFor({ timeout: 180000 });
  await status("Export ready");
  const out = join(process.env.ARTIFACTS || files, "studio.mp4");
  await writeFile(out, await download("#export"));
  const entries = "stream=codec_name,width,height,nb_frames";
  const { streams } = JSON.parse(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "json", out], {
      encoding: "utf8",
    }),
  );
  has(streams, [{ codec_name: "h264", width: 1280, height: 720, nb_frames: "240" }, { codec_name: "aac" }]);
  const samples = ffmpeg(
    ...["-ss", "8.2", "-i", out, "-t", "1", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
  );
  for (const hertz of [440, 880]) assert.ok(level(samples, hertz) > 300, hertz + " Hz is in the mix");
  const pixels = (second: string, filter: string) =>
    ffmpeg(
      ...["-ss", second, "-i", out, "-frames:v", "1", "-vf", filter],
      ...["-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
    );
  const inset = pixels("1", "crop=300:140:850:65,scale=60:28");
  assert.ok(Math.max(...inset) > 210 && Math.min(...inset) < 30, "Picture-in-picture is visible");
  const noir = pixels("9", "scale=80:45");
  let saturation = 0;
  for (let i = 0; i < noir.length; i += 3) saturation += Math.abs(noir.readUInt8(i) - noir.readUInt8(i + 1));
  assert.ok(saturation / (noir.length / 3) < 6, "Noir footage has no color");
  assert.ok(Math.max(...noir) - Math.min(...noir) > 120, "Noir footage has contrast");
});

/** How strong one frequency is in 16-bit samples at 16 kHz. */
function level(samples: Buffer, hertz: number) {
  let [x, y] = [0, 0];
  for (let i = 0; i < samples.length / 2; i++) {
    const phase = (2 * Math.PI * i * hertz) / 16000;
    x += Math.sin(phase) * samples.readInt16LE(i * 2);
    y += Math.cos(phase) * samples.readInt16LE(i * 2);
  }
  return (Math.hypot(x, y) * 4) / samples.length;
}
