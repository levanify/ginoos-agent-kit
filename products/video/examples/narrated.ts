import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readPeople } from "@agent-access/client";
import { createClient } from "../src/client.ts";
import { createVideo, peopleOf } from "../src/server.ts";

const folder = process.argv[2] ?? ".";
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
  const { id, revision } = await sdk.create({ title: "Motion Lab • Pendulum waves" });
  const master = await sdk.upload(id, "master.mp4", "video/mp4", await readFile(join(folder, "master.mp4")));
  const voice = await sdk.upload(
    id,
    "narration.wav",
    "audio/wav",
    await readFile(join(folder, "narration.wav")),
  );
  console.log("Speech analysis", await sdk.analyze(id, voice.id, { pause: 0.35 }));
  await writeFile(
    join(folder, "source.jpg"),
    Buffer.from((await sdk.inspect(id, master.id, 11.15)).image, "base64"),
  );
  const picture = await sdk.edit(id, { revision, scenes: [{ asset: master.id, seconds: 21.5, volume: 0 }] });
  const mix = await sdk.addVoiceover(id, picture.revision, {
    asset: voice.id,
    start: 0,
    seconds: Math.min(21.5, voice.duration),
  });
  const film = await sdk.setSubtitles(
    id,
    mix.revision,
    await readFile(new URL("./pendulums.srt", import.meta.url), "utf8"),
  );
  const start = performance.now();
  await sdk.render(id, film.revision);
  console.log("Render seconds", (performance.now() - start) / 1000);
  await writeFile(join(folder, "finished.mp4"), await sdk.download(id, film.revision));
  await writeFile(join(folder, "finished.srt"), (await sdk.subtitles(id)).text);
  await writeFile(join(folder, "finished.zip"), await sdk.source(id));
} finally {
  close();
}
