import { writeFile } from "node:fs/promises";
import { Database } from "./database.ts";

process.umask(0o077);
const target = process.argv[2];
if (!target) throw Error("Pass a new file path as backup destination");
const db = await Database.fromSettings({ create: false });
try {
  const copy = await db.copy();
  await writeFile(target, copy.stream(), { flag: "wx", mode: 0o600 });
  // A copy that does not open is none.
  await (await Database.open("memory:", { start: copy })).close();
} finally {
  await db.close();
}
console.log("Verified backup:", target);
