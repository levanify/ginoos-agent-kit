import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { readPeople } from "@agent-access/client";
import { createClient } from "../src/client.ts";
import { createVideo, peopleOf } from "../src/server.ts";

// A short original score made from decaying notes. No network or external media.
function score() {
  const rate = 48000;
  const pcm = Buffer.alloc(9 * rate * 2);
  const notes = [
    38, 57, 62, 66, 69, 73, 33, 52, 57, 61, 64, 69, 35, 54, 59, 62, 66, 73, 31, 50, 55, 59, 62, 69,
  ];
  for (let i = 0; i < pcm.length / 2; i++) {
    const t = i / rate;
    let sample = 0;
    for (const [k, note] of notes.entries()) {
      const age = t - k / 3;
      if (age < 0) break;
      const phase = 2 * Math.PI * 440 * 2 ** ((note - 69) / 12) * age;
      const tone = Math.sin(phase) + 0.2 * Math.sin(2.003 * phase) + 0.07 * Math.sin(3 * phase);
      const bass = note < 40;
      sample += tone * (1 - Math.exp(-age * 55)) * Math.exp(-age * (bass ? 1.3 : 3.1)) * (bass ? 0.22 : 0.18);
    }
    pcm.writeInt16LE(Math.round(30000 * sample * Math.min(1, 9 - t)), i * 2);
  }
  return execFileSync(
    "ffmpeg",
    ["-v", "error", "-f", "s16le", "-ar", String(rate), "-ac", "1", "-i", "-", "-f", "mp3", "-"],
    { input: pcm },
  );
}
const origin = "http://localhost:4800";
const people = readPeople({ OWNER_KEY: randomUUID() }, peopleOf(origin));
const { app, close } = createVideo({ origin, people, database: ":memory:" });
try {
  const me = await people.identity("me");
  const { key } = await people.connecting(me!);
  const sdk = createClient({
    origin,
    token: key!,
    fetch: async (url, init) => app.request(url.toString(), init),
  });
  const project = await sdk.create({
    title: "Orbit studies",
    scenes: [
      { shape: "knot", color: "#ad94ff", background: "#120b2c", seconds: 3, turns: 0.65, transition: "fade" },
      {
        shape: "icosahedron",
        color: "#6cefd5",
        background: "#082224",
        seconds: 2,
        turns: -0.4,
        transition: "zoom",
      },
      { shape: "torus", color: "#fdb384", background: "#330f21", seconds: 2, turns: 0.5 },
      { text: "Forms in motion", background: "#211638", seconds: 2, transition: "fade" },
    ],
    overlays: [
      { text: "01   /   Orbit", start: 0.25, seconds: 2.5, size: 32 },
      { text: "02   /   Facets", start: 3.15, seconds: 1.7, size: 32 },
      { text: "03   /   Loop", start: 5.15, seconds: 1.7, size: 32 },
    ],
  });
  const music = await sdk.upload(project.id, "chimes.mp3", "audio/mpeg", score());
  const cut = await sdk.edit(project.id, {
    revision: project.revision,
    audio: [{ asset: music.id, start: 0, seconds: 9, fadeOut: 0.7 }],
  });
  await sdk.render(cut.id, cut.revision);
  await writeFile("demo.mp4", await sdk.download(cut.id, cut.revision));
  await writeFile("demo.zip", await sdk.source(cut.id));
  console.log("Wrote demo.mp4 and demo.zip");
} finally {
  close();
}
