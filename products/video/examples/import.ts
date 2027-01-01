import { readFile } from "node:fs/promises";
import { createClient } from "../src/client.ts";

const token = process.env.VIDEO_TOKEN;
if (!token || !process.argv[2])
  throw Error("Set VIDEO_TOKEN and run node examples/import.ts path-to-source.zip");
const sdk = createClient({ origin: process.env.ORIGIN ?? "http://localhost:4800", token });
const project = await sdk.importSource(await readFile(process.argv[2]));
console.log((await sdk.open(project.id)).url);
