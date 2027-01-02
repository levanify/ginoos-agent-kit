/** The model of the failure tests: a program that the server starts for each question, as `AGENT_BRAIN_LLM=command:…` does. */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

const asked = await text(process.stdin);
/** What was fed: each source says who sells cranes. */
const said = [...asked.matchAll(/ref="(S\d+)"[^]*?(\w+) sells cranes\./g)].map(
  ([, source = "", name = ""]) => ({ source, name }),
);
const entity = ({ name }: { name: string }, at: number) => ({
  ...{ ref: `E${at + 1}`, name, type: "organisation", known: null, also: [], email: null },
  ...{ renamed: false, not: [] },
});
const claim = ({ source, name }: { source: string; name: string }, at: number) => ({
  ...{ ref: `C${at + 1}`, source, subject: `E${at + 1}`, relation: "measured", object: null },
  ...{ text: `${name} sells cranes.`, quote: `${name} sells cranes`, also_about: [], date: null },
  ...{ from: null, until: null, replaces: [], same_as: null },
});

if (said.some(({ name }) => name.startsWith("silent"))) {
  const { STUBBORN } = await import("@miso-agent-stack/testing/failures");
  spawn(process.execPath, [STUBBORN], { stdio: "inherit" });
  writeFileSync(join(tmpdir(), `asked-${process.env.PORT}`), "");
} else if (said.some(({ name }) => name.startsWith("unreadable")))
  console.log("I would rather not.");
else if (asked.includes("ways of working")) console.log(JSON.stringify({ skills: [] }));
else
  console.log(
    JSON.stringify({
      entities: said.map(entity),
      claims: said.map(claim),
      new_terms: [],
      written: [],
    }),
  );
