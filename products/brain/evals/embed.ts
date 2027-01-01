/** Make a brain of the benchmarks findable by meaning as well: AGENT_BRAIN_EMBED=openai/<model> tsx evals/embed.ts <folder> */

import { openDb } from "../src/index.js";
import { embedderFrom } from "../src/index.js";
import { embedPending } from "../tests/inside.js";
import { idsOf } from "./bench.js";
import { must } from "./must.js";

const db = await openDb(must(process.argv[2]));
let n = 0;
for (const id of (await idsOf(db)).values())
  n += await embedPending(db, id, must(embedderFrom(process.env.AGENT_BRAIN_EMBED)));
console.log(`${n} embedded`);
await db.close();
