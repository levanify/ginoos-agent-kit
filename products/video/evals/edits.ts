/**
 * After one ordinary change to a cut, is everything where people want it, and can they read every text?
 *
 * When: 12 made-up cuts, each with captions, pieces of voice and labels that were made for one shot, and music under all
 * of it. One call of `cut_video` changes the shots. A piece is right if it still starts at the same moment of its shot,
 * and is gone together with its shot. Music is right if it still starts with the film. `docs/api.md` says that all of them
 * keep their time instead, so a low score here is not a broken promise. It shows what is left for the agent to repair, and
 * `known` how much of it the agent can know: the share of pieces that are right, or that the answer calls misplaced.
 * Read: two texts with the places that they get by default. A text is right if nothing covers it.
 *
 * No model is called and no film is rendered. The page of the film comes out of the downloaded source, and Chrome says
 * where its letters are: set CHROMIUM if Chrome is somewhere else. Not measured: whether an agent repairs the rest by itself.
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { readPeople } from "@agent-access/client";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright";
import { createClient, VideoError } from "../src/client.ts";
import { createVideo, peopleOf } from "../src/server.ts";

const { BENCH_OUT, BENCH_VERSION, BENCH_MACHINE, CHROMIUM } = process.env;
if (!BENCH_OUT) throw Error("Run it with `pnpm bench`");
const EACH = 12;
const words =
  "we start with a quiet morning and then the whole team walks in to open the box that came from far away".split(
    " ",
  );

/** The same seed gives the same cuts. */
let seed = 7;
const roll = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const upTo = (most: number) => Math.floor(roll() * (most + 1));
const text = (count: number) =>
  Array.from({ length: count }, () => words[upTo(words.length - 1)]).join(" ");

/** A minute of a tone, as a WAV file. */
function tone() {
  const [rate, seconds] = [8000, 60];
  const wav = Buffer.alloc(44 + rate * seconds, 128);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(rate * seconds, 40);
  for (let i = 44; i < wav.length; i++) wav[i] = 128 + Math.round(60 * Math.sin(i / 6));
  return wav;
}

/** Something that was made for one shot, and starts `offset` seconds into it. */
type Piece = {
  kind: "caption" | "voice" | "label";
  key: string;
  shot: number;
  offset: number;
  seconds: number;
};
type Shot = { shot?: number; seconds: number };
function madeUp(asset: string) {
  const shots = Array.from({ length: 5 + upTo(2) }, () => 3 + upTo(8) / 2);
  const starts = shots.map((_, i) => shots.slice(0, i).reduce((sum, seconds) => sum + seconds, 0));
  const pieces = shots.flatMap((seconds, shot): Piece[] => [
    { kind: "caption", key: `${text(4)} ${shot}`, shot, offset: 0.5, seconds: 1 },
    { kind: "caption", key: `${text(6)} ${shot}`, shot, offset: 1.5, seconds: seconds - 2 },
    { kind: "voice", key: `${shot * 3}`, shot, offset: 0.5, seconds: seconds - 1 },
    ...(roll() < 0.5
      ? [{ kind: "label" as const, key: `Label ${shot}`, shot, offset: 0.25, seconds: 1.5 }]
      : []),
  ]);
  const of = (kind: Piece["kind"]) =>
    pieces
      .filter((piece) => piece.kind === kind)
      .map(({ key, shot, offset, seconds }) => ({
        key,
        start: (starts[shot] ?? 0) + offset,
        seconds,
      }));
  const total = shots.reduce((sum, seconds) => sum + seconds, 0);
  return {
    shots,
    pieces,
    cut: {
      scenes: shots.map((seconds, shot) => ({ text: `Shot ${shot}`, seconds })),
      subtitles: of("caption").map(({ key, ...time }) => ({ text: key, ...time })),
      overlays: of("label").map(({ key, ...time }) => ({
        text: key,
        position: "top" as const,
        ...time,
      })),
      audio: [
        { kind: "music" as const, asset, start: 0, seconds: total, volume: 0.2 },
        ...of("voice").map(({ key, ...time }) => ({
          ...{ kind: "voiceover" as const, asset, trim: Number(key) },
          ...time,
        })),
      ],
    },
  };
}
type Made = ReturnType<typeof madeUp>;

const without = (list: Shot[], at: number) => list.toSpliced(at, 1);
const newShot = { text: "New", seconds: 2 };
/** What the agent asks for, and the shots that people expect to see then. */
const changes: Record<
  string,
  (shots: Shot[], at: number) => [Parameters<typeof sdk.cut>[2][number], Shot[]]
> = {
  "remove the first shot": (shots) => [{ op: "remove", index: 0 }, without(shots, 0)],
  "remove a shot in the middle": (shots, at) => [{ op: "remove", index: at }, without(shots, at)],
  "remove the last shot": (shots) => [
    { op: "remove", index: shots.length - 1 },
    without(shots, shots.length - 1),
  ],
  "move the last shot to the start": (shots) => [
    { op: "move", index: shots.length - 1, to: 0 },
    [...shots.slice(-1), ...without(shots, shots.length - 1)],
  ],
  "add a shot at the start": (shots) => [
    { op: "insert", index: 0, scene: newShot },
    [{ seconds: newShot.seconds }, ...shots],
  ],
  "shorten a shot in the middle": (shots, at) => [
    { op: "replace", index: at, scene: { text: `Shot ${at}`, seconds: 2 } },
    shots.with(at, { shot: at, seconds: 2 }),
  ],
  // So little that most pieces still lie over their own shot.
  "make a shot in the middle 0.4 s longer": (shots, at) => {
    const seconds = (shots[at]?.seconds ?? 0) + 0.4;
    return [
      { op: "replace", index: at, scene: { text: `Shot ${at}`, seconds } },
      shots.with(at, { shot: at, seconds }),
    ];
  },
  "split a shot in the middle": (shots, at) => [{ op: "split", index: at, at: 1.5 }, shots],
};

type Changed = Awaited<ReturnType<typeof sdk.cut>>;
const about = (a: number, b: number) => Math.abs(a - b) < 0.05;
/** How many pieces are right, and how far the others are from where they belong. */
function judged({ pieces }: Made, shots: Shot[], now: Changed) {
  const end = shots.reduce((sum, { seconds }) => sum + seconds, 0);
  const music = now.audio.find(({ kind }) => kind === "music");
  const found = ({ kind, key }: Piece) =>
    kind === "voice"
      ? now.audio.find((sound) => sound.kind === "voiceover" && sound.trim === Number(key))
      : [...now.subtitles, ...now.overlays].find((one) => "text" in one && one.text === key);
  const away: number[] = [];
  const right = pieces.filter((piece) => {
    const at = shots.findIndex(({ shot }) => shot === piece.shot);
    const left = (shots[at]?.seconds ?? 0) - piece.offset;
    const is = found(piece);
    // Its shot is gone, or too short to hold it.
    if (left < 0.125) return !is;
    if (!is) return false;
    const start = shots.slice(0, at).reduce((sum, { seconds }) => sum + seconds, piece.offset);
    away.push(Math.abs(is.start - start));
    return about(is.start, start) && about(is.seconds, Math.min(piece.seconds, left));
  });
  const isMusicRight = music?.start === 0 && music.seconds <= end + 0.05;
  const named = new Set<unknown>(
    (now.misplaced ?? []).map(({ track, index }) => now[track][index]),
  );
  const known = pieces.filter((piece) => right.includes(piece) || named.has(found(piece)));
  const share = (list: Piece[], isMusicIn: boolean) =>
    (list.length + (isMusicIn ? 1 : 0)) / (pieces.length + 1);
  return {
    right: share(right, isMusicRight),
    known: share(known, isMusicRight || named.has(music)),
    drift: away.reduce((sum, one) => sum + one, 0) / Math.max(1, away.length),
  };
}

/** Texts that are there at the same time, with only what an agent has to give. */
const together: Record<string, () => { scene: string; labels: string[]; caption?: string }> = {
  "a label and a caption": () => ({
    scene: "One",
    labels: [text(1 + upTo(3))],
    caption: text(3 + upTo(12)),
  }),
  "two labels": () => ({ scene: "One", labels: [text(1 + upTo(3)), text(1 + upTo(3))] }),
  "a title and a caption": () => ({
    scene: text(2 + upTo(8)),
    labels: [],
    caption: text(3 + upTo(12)),
  }),
  "a title and a label": () => ({ scene: text(2 + upTo(8)), labels: [text(1 + upTo(3))] }),
};
/** Runs in the page of the film. The share of the letters of each text on which something else lies. */
function coveredIn() {
  const shown = [...document.querySelectorAll("section span, aside span")].filter(
    (span) => getComputedStyle(span).visibility === "visible",
  );
  return shown.map((span) => {
    const range = document.createRange();
    range.selectNodeContents(span);
    const points = [...range.getClientRects()].flatMap((line) =>
      Array.from({ length: 200 }, (_, i) => ({
        x: line.x + (line.width * ((i % 20) + 0.5)) / 20,
        y: line.y + (line.height * (Math.floor(i / 20) + 0.5)) / 10,
      })),
    );
    // Containers of other texts are as large as the film and show nothing, so only what paints counts.
    const top = ({ x, y }: { x: number; y: number }) =>
      document
        .elementsFromPoint(x, y)
        .find(({ tagName }) => tagName === "SPAN" || tagName === "SECTION");
    // Its own shot shows where a space hangs over the end of a line. Outside the picture there is nothing.
    const isCovered = (over: Element | undefined) => over !== span && !over?.contains(span);
    return points.filter((point) => isCovered(top(point))).length / Math.max(1, points.length);
  });
}

const origin = "http://localhost:4800";
const people = readPeople({ OWNER_KEY: randomUUID() }, peopleOf(origin));
const { app, close } = await createVideo({ origin, people, database: "memory:" });
const me = await people.identity("me");
const token = me && (await people.connecting(me)).key;
if (!token) throw Error("The owner has no agent token");
const sdk = createClient({
  origin,
  token,
  fetch: async (url, init) => app.request(url.toString(), init),
});
const browser = await chromium.launch(
  CHROMIUM ? { executablePath: CHROMIUM } : { channel: "chrome" },
);
try {
  const cases = [];
  const sound = tone();
  for (let cut = 1; cut <= EACH; cut++) {
    const { id, revision } = await sdk.create({ title: `Cut ${cut}` });
    const made = madeUp((await sdk.upload(id, "tone.wav", "audio/wav", sound)).id);
    const first = await sdk.edit(id, { revision, ...made.cut });
    const shots = made.shots.map((seconds, shot) => ({ shot, seconds }));
    if (judged(made, shots, first).right !== 1)
      throw Error("Before a change everything has to be right");
    const middle = 1 + upTo(shots.length - 3);
    for (const [group, change] of Object.entries(changes)) {
      const [operation, after] = change(shots, middle);
      const now = (await sdk.read(id)).revision;
      const changed = await sdk.cut(id, now, [operation]).catch((error: unknown) => {
        if (error instanceof VideoError && error.status === 400) return undefined;
        throw error;
      });
      cases.push({
        id: `${group}, cut ${cut}`,
        group,
        from: `cut ${cut}`,
        ...(cut % 3 === 0 && { held: true }),
        // An agent that is refused has not changed anything yet, and has to do all of it in another way.
        values: {
          ...(changed ? judged(made, after, changed) : { right: 0 }),
          refused: changed ? 0 : 1,
        },
      });
      if (changed) await sdk.restore(id, changed.revision, first.revision);
    }
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  for (const [group, texts] of Object.entries(together))
    for (let i = 1; i <= EACH; i++) {
      const { scene, labels, caption } = texts();
      const time = { start: 0.5, seconds: 3 };
      const { id } = await sdk.create({
        title: group,
        scenes: [{ text: scene, seconds: 4 }],
        overlays: labels.map((label) => ({ text: label, ...time })),
        subtitles: caption ? [{ text: caption, ...time }] : [],
      });
      const film = unzipSync(await sdk.source(id))["index.html"];
      if (!film) throw Error("The source has no page");
      await page.setContent(strFromU8(film));
      const covered = await page.evaluate(coveredIn);
      if (covered.length !== 1 + labels.length + (caption ? 1 : 0))
        throw Error("A text is missing");
      const mean = covered.reduce((sum, one) => sum + one, 0) / covered.length;
      cases.push({
        id: `${group} ${i}`,
        group,
        ...(i % 3 === 0 && { held: true }),
        values: {
          right: covered.filter((share) => share < 0.05).length / covered.length,
          covered: mean,
        },
      });
    }
  const result = {
    benchmark: "edits",
    form: "synthetic",
    question: "After one ordinary change, is everything where people want it?",
    data: { source: "evals/edits.ts", version: "1, seed 7", licence: "Apache-2.0" },
    subject: { name: "agent-video-sdk", version: BENCH_VERSION },
    run: {
      command: "pnpm bench",
      machine: BENCH_MACHINE,
      at: new Date().toISOString(),
      model: null,
    },
    metrics: {
      right: { unit: "share", better: "higher" },
      known: { unit: "share", better: "higher" },
      refused: { unit: "share", better: "lower" },
      drift: { unit: "seconds", better: "lower" },
      covered: { unit: "share", better: "lower" },
    },
    main: "right",
    cases,
  };
  writeFileSync(BENCH_OUT, JSON.stringify(result));
} finally {
  await browser.close();
  await close();
}
