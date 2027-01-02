/** Studio as a person uses it, in a real browser. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { atEnd } from "@miso-agent-stack/testing";
import { unzipSync } from "fflate";
import type { Locator } from "playwright";
import { type TestContext, test } from "vitest";
import { folder, has, tone } from "../support.ts";
import { hold, listen, lose, openBrowser, writes } from "./support.ts";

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
  atEnd(t, () => assert.deepEqual(errors, []));
  const click = (selector: string) => page.locator(selector).click();
  const saved = (revision: number) =>
    page.locator("#saved", { hasText: `r${revision} · Saved` }).waitFor();
  const status = (text: string | RegExp) => page.locator("#status", { hasText: text }).waitFor();
  const snap = async (name: string) => {
    if (process.env.ARTIFACTS)
      await page.screenshot({ path: join(process.env.ARTIFACTS, name + ".png") });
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
  /** Opens a new film with these title cards. */
  async function film(title: string, ...cards: string[]) {
    const { id } = await server.sdk.create({ title, scenes: cards.map(card) });
    await page.goto("about:blank");
    await page.goto(server.origin + "/studio#" + id);
    await status("Saved to workspace");
    return id;
  }
  const shows = (selector: string, value: string) =>
    page.waitForFunction(
      ([selector = "", value]) =>
        document.querySelector<HTMLInputElement>(selector)?.value === value,
      [selector, value],
    );
  return { ...server, page, click, saved, status, snap, download, project, film, shows };
}
const card = (text: string) => ({ text, seconds: 2 });
const TEXT = '#inspector [name="text"]';

/** Drops one thing on another. Chromium does not start a native drag for a synthetic mouse in every version. */
async function drag(from: Locator, to: Locator, clientX: number, meanwhile?: () => Promise<void>) {
  const dataTransfer = await from.evaluateHandle((el) => {
    const data = new DataTransfer();
    el.dispatchEvent(new DragEvent("dragstart", { dataTransfer: data, bubbles: true }));
    return data;
  });
  await meanwhile?.();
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
    (await project()).scenes.map((s) =>
      "shape" in s ? s.shape : "text" in s ? s.text : "footage",
    );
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

test("a half-written note waits at its film", async (t) => {
  const { page, click, film, shows } = await studio(t);
  const [a, b] = [await film("A", "one"), await film("B", "two")];
  await click('[data-tab="comments"]');
  await page.fill("#note", "About B, half wr");
  await page.selectOption("#library", a);
  await shows("#title", "A");
  assert.equal(await page.inputValue("#note"), "");
  await page.selectOption("#library", b);
  await shows("#title", "B");
  assert.equal(await page.inputValue("#note"), "About B, half wr");
});

test("no answer writes over what somebody is typing", async (t) => {
  const { page, click, film, saved, sdk, status } = await studio(t);
  const id = await film("Old title", "one", "two");
  const titles = async () => {
    const { title, scenes } = await sdk.read(id);
    return [title, ...scenes.map((scene) => ("text" in scene ? scene.text : ""))];
  };

  const opening = await hold(page, (request) => request.url().endsWith(id + "/open"));
  await sdk.edit(id, { revision: 1, title: "By an agent" });
  await opening.asked;
  await page.fill(TEXT, "my new words");
  opening.release();
  await page.locator("#saved", { hasText: "r2 · Unapplied" }).waitFor();
  assert.equal(await page.inputValue(TEXT), "my new words");

  const applying = await hold(page, writes("/edits"));
  await click("#inspector button");
  await applying.asked;
  await page.locator(TEXT).press("End");
  await page.locator(TEXT).pressSequentially(", and more");
  await page.fill("#title", "New title");
  await page.press("#title", "Enter");
  applying.release();
  await page.locator("#saved", { hasText: "r4 · Unapplied" }).waitFor();
  assert.deepEqual(await titles(), ["New title", "my new words", "two"]);
  assert.equal(await page.inputValue(TEXT), "my new words, and more");
  await click("#inspector button");
  await saved(5);
  assert.deepEqual(await titles(), ["New title", "my new words, and more", "two"]);

  await click('[data-tab="comments"]');
  await page.fill("#note", "First note");
  const posting = await hold(page, writes("/comments"));
  await click("#comment button");
  await posting.asked;
  await page.fill("#note", "Second note, half wr");
  posting.release();
  await status("Comment saved");
  assert.equal(await page.inputValue("#note"), "Second note, half wr");
});

test("a title that was refused stays, and can be saved again or given up", async (t) => {
  const { page, film, saved, sdk, status, shows } = await studio(t);
  const id = await film("Old", "one");
  await page.fill("#title", "Mine");
  await sdk.edit(id, { revision: 1, title: "By an agent" });
  await page.press("#title", "Enter");
  await status("Read the latest revision");
  await page.locator("#saved", { hasText: "r2 · Unapplied" }).waitFor();
  assert.equal(await page.inputValue("#title"), "Mine");
  await page.focus("#title");
  await page.press("#title", "Enter");
  await saved(3);
  assert.equal((await sdk.read(id)).title, "Mine");
  await page.fill("#title", " ");
  await page.press("#title", "Enter");
  await shows("#title", "Mine");
  await saved(3);
});

test("the selection follows its clip when somebody else changes the cut, or goes away", async (t) => {
  const { page, click, film, saved, sdk, status } = await studio(t);
  const id = await film("Story", "keep me", "delete me", "last");
  const left = async () =>
    (await sdk.read(id)).scenes.map((scene) => ("text" in scene ? scene.text : ""));
  await page.locator(".lane.scenes button").nth(1).click();
  await sdk.cut(id, 1, [{ op: "insert", index: 0, scene: card("intro") }]);
  await saved(2);
  assert.equal(await page.inputValue(TEXT), "delete me");
  await click("#remove");
  await saved(3);
  assert.deepEqual(await left(), ["intro", "keep me", "last"]);
  await page.getByText("Select a clip to edit its properties.").waitFor();

  await page.locator(".lane.scenes button").nth(1).click();
  await sdk.cut(id, 3, [
    { op: "replace", index: 1, scene: card("changed") },
    { op: "move", index: 1, to: 0 },
  ]);
  await saved(4);
  await status("The cut changed");
  await click("#remove");
  await status("Nothing is selected");
  assert.deepEqual(await left(), ["changed", "intro", "last"]);

  const lane = page.locator(".lane.scenes");
  await drag(lane.locator("button").first(), lane, 1400, async () => {
    await sdk.cut(id, 4, [{ op: "remove", index: 0 }]);
    await saved(5);
  });
  await status("The cut changed while you dragged");
  assert.deepEqual(await left(), ["intro", "last"]);

  await lane.locator("button").first().click();
  await sdk.cut(id, 5, [{ op: "insert", index: 2, scene: card("intro") }]);
  await saved(6);
  await status("The cut changed");
  await click("#remove");
  await status("Nothing is selected");
  assert.deepEqual(
    await left(),
    ["intro", "last", "intro"],
    "Which of the two equal ones is not certain",
  );
});

test("a late answer does not take the page back to another film, or to an older cut", async (t) => {
  const { page, film, saved, sdk, shows } = await studio(t);
  const [b, a] = [await film("B", "two"), await film("A", "one")];
  const opens = (request: { url(): string }) => request.url().endsWith(a + "/open");
  const forA = await hold(page, opens);
  await sdk.edit(a, { revision: 1, scenes: [card("one by an agent")] });
  await forA.asked;
  await page.selectOption("#library", b);
  await shows("#title", "B");
  forA.release();
  await page.waitForTimeout(500);
  assert.deepEqual([await page.inputValue("#title"), new URL(page.url()).hash], ["B", "#" + b]);

  await page.selectOption("#library", a);
  await shows("#title", "A");
  const older = await hold(page, opens);
  await sdk.edit(a, { revision: 2, scenes: [card("again by an agent")] });
  await older.asked;
  await sdk.edit(a, { revision: 3, title: "A2" });
  await page.click("#reload");
  await saved(4);
  const shown = await page.evaluateHandle(() => {
    const seen: (string | null)[] = [];
    const saved = document.querySelector("#saved");
    if (saved)
      new MutationObserver(() => seen.push(saved.textContent)).observe(saved, { childList: true });
    return seen;
  });
  older.release();
  await page.waitForTimeout(500);
  assert.deepEqual(await shown.jsonValue(), [], "It never showed revision 3 again");
  assert.equal(await page.inputValue("#title"), "A2");

  const versions = await hold(page, (request) => request.url().endsWith(a + "/history"));
  await page.click('[data-tab="history"]');
  await versions.asked;
  await page.selectOption("#library", b);
  await shows("#title", "B");
  versions.release();
  await page.waitForTimeout(500);
  assert.equal(
    await page.locator("#history .note").count(),
    0,
    "Restoring one would change film B",
  );
});

test("pressing again after a lost answer makes one note, one project and one file", async (t) => {
  const { page, click, film, sdk, status, shows } = await studio(t);
  const id = await film("L", "one");
  await click('[data-tab="comments"]');
  await page.fill("#note", "Is this too fast?");
  await lose(page, writes("/comments"));
  await click("#comment button");
  await status("fetch");
  assert.equal(await page.inputValue("#note"), "Is this too fast?");
  await sdk.edit(id, { revision: 1, title: "Changed since" });
  await shows("#title", "Changed since");
  await click("#comment button");
  await status("Comment saved");
  assert.equal((await sdk.comments(id)).length, 1);

  await page.fill("#note", "Too fast");
  await lose(page, writes("/comments"));
  await click("#comment button");
  await status("fetch");
  await page.fill("#note", "");
  await click("#ruler");
  await page.fill("#note", "Too fast");
  await click("#comment button");
  await status("Comment saved");
  const [later, first] = (await sdk.comments(id)).filter(({ body }) => body === "Too fast");
  assert.ok(
    first?.at === 0 && later && later.at > 0,
    "The same words at another moment are another note",
  );

  const files = folder(t);
  const [one, two] = [join(files, "one.wav"), join(files, "two.wav")];
  await writeFile(one, tone(1));
  await writeFile(two, tone(2));
  let uploads = 0;
  await lose(page, (request) => writes("/media")(request) && ++uploads === 2);
  await page.setInputFiles("#upload", [one, two]);
  await status("fetch");
  await page.setInputFiles("#upload", [one, two]);
  await status("Media imported");
  assert.deepEqual(
    (await sdk.media(id)).map(({ name }) => name),
    ["one.wav", "two.wav"],
  );
  assert.equal(await page.locator("#assets .asset").count(), 2);

  await click("#new");
  await page.fill("#projectName", "Twice");
  await lose(page, writes("/videos"));
  await click("#setup button.primary");
  await status("fetch");
  await click("#setup button.primary");
  await shows("#title", "Twice");
  assert.equal((await sdk.list("Twice")).length, 1);
});

test("gives an agent its own token", async (t) => {
  const { page, click, origin } = await studio(t);
  await click("#connect");
  await page.locator("#agents[open]").waitFor();
  assert.equal(await page.inputValue("#endpoint"), origin + "/mcp");
  const headers = { authorization: "Bearer " + (await page.inputValue("#agentKey")) };
  assert.equal((await fetch(origin + "/v1/videos", { headers })).status, 200);
  await click("#done");
  await page.waitForFunction(
    () => document.querySelector<HTMLInputElement>("#agentKey")?.value === "",
  );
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
  for (const name of ["index.html", "shape.js", "three.core.js", "captions.srt"])
    assert.ok(zip[name], name);
  assert.equal(
    JSON.parse(new TextDecoder().decode(zip["timeline.json"])).audio[0].kind,
    "voiceover",
  );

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
  has(streams, [
    { codec_name: "h264", width: 1280, height: 720, nb_frames: "240" },
    { codec_name: "aac" },
  ]);
  const samples = ffmpeg(
    ...["-ss", "8.2", "-i", out, "-t", "1", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
  );
  for (const hertz of [440, 880])
    assert.ok(level(samples, hertz) > 300, hertz + " Hz is in the mix");
  const pixels = (second: string, filter: string) =>
    ffmpeg(
      ...["-ss", second, "-i", out, "-frames:v", "1", "-vf", filter],
      ...["-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
    );
  const inset = pixels("1", "crop=300:140:850:65,scale=60:28");
  assert.ok(Math.max(...inset) > 210 && Math.min(...inset) < 30, "Picture-in-picture is visible");
  const noir = pixels("9", "scale=80:45");
  let saturation = 0;
  for (let i = 0; i < noir.length; i += 3)
    saturation += Math.abs(noir.readUInt8(i) - noir.readUInt8(i + 1));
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
