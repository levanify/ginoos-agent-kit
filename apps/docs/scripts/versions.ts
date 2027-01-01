/**
 * Writes the latest release of everything into versions.json, the one place that has them.
 *   pnpm versions           `--released` of `pnpm reference` runs after it
 *   pnpm versions --check   writes nothing, and fails if there is something newer
 * It asks git for the tags of this repository, and of the old one that each product had.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { IDS, oldRepositoryOf, tagged, type Version, versionOf } from "../.vitepress/sdks.ts";
import { REPOSITORY } from "../.vitepress/site.ts";
import { root } from "./catalogue.ts";
import { latest } from "./newest.ts";

function tagsOf(repository: string): string[] {
  const address = `https://github.com/levanify/${repository}.git`;
  const said = execFileSync("git", ["ls-remote", "--tags", "--refs", address], {
    encoding: "utf8",
  });
  return said.split("\n").flatMap((line) => line.split("refs/tags/")[1] ?? []);
}

const check = process.argv.includes("--check");
const here = tagsOf(REPOSITORY);
let isBehind = false;
const next = Object.fromEntries(
  IDS.map((id): [string, Version] => {
    const version = latest(tagsOf(oldRepositoryOf(id)), here, tagged(id));
    if (!version) throw new Error(`${id} has no release with a plain number.`);
    const now = versionOf(id);
    if (version.version !== now) {
      console.log(`${id}: ${now} -> ${version.version}`);
      isBehind = true;
    }
    return [id, version];
  }),
);
if (!check) writeFileSync(join(root, "versions.json"), `${JSON.stringify(next, null, 2)}\n`);
else if (isBehind) {
  console.error("versions.json is not what is released. Run `pnpm versions`.");
  process.exitCode = 1;
}
