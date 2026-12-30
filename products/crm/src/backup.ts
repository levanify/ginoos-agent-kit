import { dbPath, snapshot } from "./database.ts";

process.umask(0o077);
const target = process.argv[2];
if (!target) throw Error("Pass a new file path as backup destination");
await snapshot(dbPath(), target);
console.log("Verified backup:", target);
