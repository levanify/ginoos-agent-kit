/** Uses a database and does not close it. Then the process ends by itself, or is killed if it should leave files behind. */
import { openDatabase } from "../src/index.ts";

const [url = "", how] = process.argv.slice(2);
const db = await openDatabase({ url, name: "alive", migrations: ["CREATE TABLE a (b text)"] });
await db.run("INSERT INTO a VALUES ($1)", ["x"]);
await db.transaction((sql) => sql.run("INSERT INTO a VALUES ($1)", ["y"]));
if (how === "killed") process.kill(process.pid, "SIGKILL");
