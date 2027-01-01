import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** The comment that a file starts with, when its first import comes directly after. */
const HEAD = /^(?:\/\*\*?[\s\S]*?\*\/\n|(?:\/\/.*\n)+)(?=import )/;

/**
 * Formats one product. oxfmt sorts imports, and takes the comment above the first one along, although it is about the
 * file. An empty line below it keeps it on top, so this adds one where it would move.
 */
export function formatted(folder) {
  const heads = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "--", folder],
    { encoding: "utf8", maxBuffer: 1e9 },
  )
    .split("\n")
    .filter((path) => /\.[mc]?[jt]sx?$/.test(path) && existsSync(path))
    .map((path) => [path, readFileSync(path, "utf8")])
    .filter(([, text]) => HEAD.test(text));
  const format = () => execFileSync("node_modules/.bin/oxfmt", [folder], { stdio: "ignore" });
  format();
  const moved = heads.filter(
    ([path, text]) => !readFileSync(path, "utf8").startsWith(text.slice(0, 3)),
  );
  for (const [path, text] of moved)
    writeFileSync(
      path,
      text.replace(HEAD, (head) => `${head}\n`),
    );
  if (moved.length) format();
}
