import { backup, DatabaseSync } from "node:sqlite";
import { dbPath } from "./store.js";
import { openSync, closeSync } from "node:fs";
process.umask(0o077);
const target = process.argv[2];
if (!target) throw Error("Pass a new file path as backup destination");
const db = new DatabaseSync(dbPath(), { readOnly: true });
closeSync(openSync(target, "wx"));
await backup(db, target);
db.close();
const copy = new DatabaseSync(target, { readOnly: true });
if (copy.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
  throw Error("Backup failed integrity check");
copy.close();
console.log("Verified backup:", target);
