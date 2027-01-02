/**
 * Makes another product from this template, in a folder beside it:
 *
 *   pnpm new invoices --title "Invoices" --port 4630
 *
 * `--item` is what one of them is called, if that is not the name without its last s. The template's own
 * parts are not in there, such as this file. The new files are added to git, because the checks read only those.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Script } from "node:vm";
import { openDatabase } from "@miso-agent-stack/database";

const text = { type: "string" } as const;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { title: text, item: text, port: text },
});
const [name = ""] = positionals;
const { item = name.replace(/ies$/, "y").replace(/s$/, ""), port = "4700" } = values;
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const { title = capital(name) } = values;
const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, { encoding: "utf8" });

// Miso Agent Stack puts the name in front of every tool, so it takes only this.
for (const word of [name, item])
  if (!/^[a-z][a-z0-9]{1,19}$/.test(word))
    throw Error(
      `Use one word of lowercase letters instead of "${word}": pnpm new invoices --item invoice`,
    );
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
  if (clashes(word === item ? "note" : "notes", word))
    throw Error(
      `The code uses the word "${word}" for something else already. Choose another name or --item.`,
    );
}
await database.close();
/** The type of one of them. A product of sites has a class `Site` already, for example. */
const type = capital(item) + (clashes("Note", capital(item)) ? "Item" : "");

/** Whether a file has both, so that nobody could tell them apart when `was` is called `word`. */
function clashes(was: string, word: string) {
  return run("git", "ls-files", "src", "public")
    .split("\n")
    .some((path) => {
      if (!path) return false;
      const words = new Set(ownWords(path).match(/\w+/g));
      return words.has(was) && words.has(word);
    });
}
/** Without comments, names of files, and what is reached through something else, as `reply` in `Kit.reply`. */
function ownWords(path: string) {
  const all = readFileSync(path, "utf8");
  if (!path.endsWith("s") || path.endsWith(".css")) return all;
  return all
    .replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, "")
    .replace(/ from "[^"]*"/g, "")
    // Options of the shared packages. They stand where no name of ours does.
    .replace(/\b(errors|lock|print)\b/g, "")
    .replace(/(?<!\.)\.\w+|static readonly \w+/g, "");
}

const folder = `../${name}`;
if (existsSync(folder)) throw Error(`There is a folder products/${name} already.`);
const files = run("git", "ls-files").split("\n");
for (const path of files) if (path && existsSync(path)) cpSync(path, join(folder, path));
process.chdir(folder);

rmSync("tests/new", { recursive: true });
rmSync("scripts/new.ts");
rmSync("tests/released/contract.json");
rmSync("evals/baselines", { recursive: true });
writeFileSync("tests/released/steps.json", "[]\n");

const kept = /^LICENSE$/;
for (const path of files) {
  if (!path || kept.test(path) || !existsSync(path)) continue;
  const before = readFileSync(path, "utf8");
  const after = before
    .replace(/^.*<only-template>[\s\S]*?<\/only-template>.*\n/gm, "")
    .replace(/^ +"(new|test:new)": .*\n/gm, "")
    .replaceAll("products/template", `products/${name}`)
    .replaceAll('title: "Notes"', () => `title: ${JSON.stringify(title)}`)
    .replace(/^# Notes$/m, () => `# ${title}`)
    .replace(
      /\b([Aa]) note\b/g,
      (_, article) => `${article}${/^[aeiou]/.test(item) ? "n" : ""} ${item}`,
    )
    .replace(/(?<![a-z])notes(?![a-z])/g, name)
    .replace(/(?<![a-z])note(?![a-z])/g, item)
    .replace(/Notes(?![a-z])/g, capital(name))
    .replace(/\bNote\b/g, path.endsWith(".ts") ? type : capital(item))
    .replace(/Note(?![a-z])/g, capital(item))
    .replace(/\b4700\b/g, port);
  if (after !== before) writeFileSync(path, after);
}
run("pnpm", "install", "--no-frozen-lockfile", "--prefer-offline");
run("git", "add", "--all", ".");
run("pnpm", "fix");
run("pnpm", "test:update");
run("pnpm", "bench", "--save");
run("git", "add", "--all", ".");
console.log(
  `${title} is in products/${name}. Run \`pnpm check\` there, commit, and go on with docs/new-product.md.`,
);
