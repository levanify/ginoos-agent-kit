/**
 * Turns this template into another product, in place:
 *
 *   pnpm new invoices --title "Invoices" --port 4630
 *
 * `--item` is what one of them is called, if that is not the name without its last s. Then the template's own
 * parts are gone, this file too.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Script } from "node:vm";
import { openDatabase } from "@agent-kit/database";

const text = { type: "string" } as const;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { title: text, item: text, port: text },
});
const [name = ""] = positionals;
const { item = name.replace(/ies$/, "y").replace(/s$/, ""), port = "4700" } = values;
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const { title = capital(name) } = values;
const run = (command: string, ...args: string[]) => execFileSync(command, args, { encoding: "utf8" });

// Agent Kit puts the name in front of every tool, so it takes only this.
for (const word of [name, item])
  if (!/^[a-z][a-z0-9]{1,19}$/.test(word))
    throw Error(`Use one word of lowercase letters instead of "${word}": pnpm new invoices --item invoice`);
if (!/^\d{4,5}$/.test(port)) throw Error("The port is a number, such as 4630.");
const database = await openDatabase({ url: "memory:", name: "words", migrations: [] });
for (const word of [name, item]) {
  try {
    new Script(`"use strict"; async () => { let ${word}; }`);
    await database.run(`CREATE TABLE ${word}(${word} text)`);
    await database.run(`DROP TABLE ${word}`);
  } catch {
    throw Error(`"${word}" is a word of JavaScript or SQL. Choose another name or --item.`);
  }
  if (
    run("git", "ls-files", "src", "public")
      .split("\n")
      .some((path) => path && has(path, word))
  )
    throw Error(
      `The code uses the word "${word}" for something else already. Choose another name or --item.`,
    );
}
await database.close();
function has(path: string, word: string) {
  return new RegExp(`\\b${word}\\b`, "i").test(readFileSync(path, "utf8"));
}

rmSync("tests/new", { recursive: true });
rmSync("scripts/new.ts");
rmSync("tests/released/contract.json");
rmSync("evals/baselines", { recursive: true });
writeFileSync("tests/released/steps.json", "[]\n");

const kept =
  /^(vendor\/|LICENSE$|pnpm-lock\.yaml$|scripts\/(standard|bench)\.mjs$|\.github\/workflows\/guard\.yml$)/;
for (const path of run("git", "ls-files").split("\n")) {
  if (!path || kept.test(path) || !existsSync(path)) continue;
  const before = readFileSync(path, "utf8");
  const after = before
    .replace(/^.*<only-template>[\s\S]*?<\/only-template>.*\n/gm, "")
    .replace(/^ +"(new|test:new)": .*\n/gm, "")
    .replaceAll('title: "Notes"', () => `title: ${JSON.stringify(title)}`)
    .replace(/^# Notes$/m, () => `# ${title}`)
    .replace(/\b([Aa]) note\b/g, (_, article) => `${article}${/^[aeiou]/.test(item) ? "n" : ""} ${item}`)
    .replace(/(?<![a-z])notes(?![a-z])/g, name)
    .replace(/(?<![a-z])note(?![a-z])/g, item)
    .replace(/Notes(?![a-z])/g, capital(name))
    .replace(/Note(?![a-z])/g, capital(item))
    .replace(/\b4700\b/g, port);
  if (after !== before) writeFileSync(path, after);
}
run("pnpm", "fix");
run("pnpm", "test:update");
run("pnpm", "bench", "--save");
console.log(`This is ${title} now. Run \`pnpm check\`, commit, and go on with docs/new-product.md.`);
