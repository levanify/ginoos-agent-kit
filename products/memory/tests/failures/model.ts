/** The model of the failure tests: a program that the server starts for each question, as `AGENT_MEMORY_LLM=command:…` does. */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

const asked = await text(process.stdin);
/** What the person wrote in each turn. A turn is a JSON object on a line of its own. */
const said = [...asked.matchAll(/^\{"turn":.*"user":"([^"]*)"/gm)].map(([, words = ""]) => words);
const fact = (words: string, at: number) => ({
  ...{ text: words.slice(0, 100).trim(), kind: "note", only_this_project: false },
  ...{ quote: "", turns: [at + 1], since: null, replaces: [] },
});

if (said.some((words) => words.startsWith("silent"))) {
  const { STUBBORN } = await import("@miso-agent-stack/testing/failures");
  spawn(process.execPath, [STUBBORN], { stdio: "inherit" });
  writeFileSync(join(tmpdir(), `asked-${process.env.PORT}`), "");
} else if (said.some((words) => words.startsWith("unreadable"))) console.log("I would rather not.");
else console.log(JSON.stringify({ facts: said.map(fact), outdated: [], said_again: [] }));
