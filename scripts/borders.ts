#!/usr/bin/env node
/**
 * Who may import whom across the parts of this repository: node scripts/borders.ts
 * Products and Kit use the shared packages, by name. Nothing uses a product, so that each can be installed and released alone.
 * What the folders inside one part may import is in the `standard.json` of that part.
 */
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { folderOf, git, isShared, type Parts, parts } from "./parts.ts";

/** A test that starts a product behind Kit uses the helpers of Kit's own. */
const mayReach = (from: string, to: string) =>
  /^products\/[^/]+\/pilot\//.test(from) && to.startsWith("pilot/");

/** What is wrong, as [file, sentence]. `texts` has the text of each file with code. */
export function broken(all: Parts, texts: Map<string, string>): [string, string][] {
  const problems: [string, string][] = [];
  const names = new Map([...all].map(([folder, { manifest }]) => [manifest.name, folder]));
  const judge = (path: string, from: string, to: string) => {
    if (from === to || isShared(to)) return;
    if (isShared(from))
      problems.push([
        path,
        `Shared code must not use ${to === "." ? "Kit" : to}. Let the caller pass in what differs.`,
      ]);
    else
      problems.push([
        path,
        `${from === "." ? "Kit" : from} must not use ${to === "." ? "Kit itself" : to}. Move what both need into packages/, or call the product at its address.`,
      ]);
  };
  for (const [folder, { manifest, uses }] of all) {
    const path = folder === "." ? "package.json" : `${folder}/package.json`;
    for (const used of uses) judge(path, folder, used);
    for (const kind of ["dependencies", "devDependencies"] as const)
      for (const [name, wanted] of Object.entries(manifest[kind] ?? {}))
        if (isShared(names.get(name) ?? "") && wanted !== "workspace:*")
          problems.push([
            path,
            `Write "workspace:*" for ${name}, so that everyone uses the code that is here.`,
          ]);
  }
  for (const [path, text] of texts) {
    const from = folderOf(path);
    for (const [, wanted = ""] of text.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"'\n]+)["']/g,
    )) {
      if (wanted.startsWith(".")) {
        const target = posix.join(posix.dirname(path), wanted);
        if (folderOf(target) !== from && !mayReach(path, target))
          if (isShared(folderOf(target)))
            problems.push([
              path,
              `Import ${all.get(folderOf(target))?.manifest.name ?? target} by its name, and not by its path.`,
            ]);
          else judge(path, from, folderOf(target));
      } else {
        const name = wanted.split("/", wanted.startsWith("@") ? 2 : 1).join("/");
        const to = names.get(name);
        if (to === undefined || to === from) continue;
        judge(path, from, to);
        if (isShared(to) && !all.get(from)?.uses.includes(to))
          problems.push([
            path,
            `Add ${name} to the package.json of ${from}. It is found here only by luck.`,
          ]);
      }
    }
  }
  return problems;
}

if (import.meta.main) {
  const files = git("ls-files", "-z")
    .split("\0")
    .filter((path) => path && existsSync(path));
  const code = files.filter(
    (path) =>
      /\.[cm]?[jt]sx?$/.test(path) &&
      !/(^|\/)(vendor|fixtures|generated)\//.test(path) &&
      !isTestOfTop(path),
  );
  const problems = broken(
    parts(files),
    new Map(code.map((path) => [path, readFileSync(path, "utf8")])),
  );
  for (const [path, says] of problems) console.error(`${path}\n  ${says}`);
  console.error(
    problems.length
      ? `\n${problems.length} imports cross a border.`
      : "No import crosses a border.",
  );
  process.exitCode = problems.length ? 1 : 0;
}
/** The tests of Kit test the packages too, from inside. */
function isTestOfTop(path: string) {
  return folderOf(path) === "." && /^(tests|evals|pilot|scripts|standard)\//.test(path);
}
