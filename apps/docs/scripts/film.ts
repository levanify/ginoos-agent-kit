/**
 * Fetches the film of the first page into public/, where git does not keep it, because it has 48 MB.
 * Before it is published the site needs it: pnpm film
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { film } from "../.vitepress/theme/film.ts";
import { root } from "./catalogue.ts";

const sum = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const path = join(root, "public", film.src);
if (existsSync(path) && sum(readFileSync(path)) === film.sha256) console.log("It is there.");
else {
  const answer = await fetch(film.from, { signal: AbortSignal.timeout(300_000) });
  if (!answer.ok) throw new Error(`${film.from} answered ${answer.status}.`);
  const bytes = await answer.bytes();
  if (sum(bytes) !== film.sha256)
    throw new Error(`${film.from} is another file: its checksum is ${sum(bytes)}.`);
  writeFileSync(path, bytes);
  console.log(`Wrote ${path}.`);
}
