#!/usr/bin/env node
/**
 * Who may use whom across the parts of this repository: node scripts/borders.ts [folder of the repository]
 * Products and Kit use the shared packages by name, and of another product only what `OFFERED` names.
 * What the folders inside one part may import is in the `standard.json` of that part.
 * It needs no install, because the judge runs it from `main` over the files of a change.
 */
import { readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { posix } from "node:path";
import { importsIn, strip } from "./imports.ts";
import {
  APART,
  circles,
  FOR_TESTS,
  filesHere,
  isShared,
  linkedBy,
  manifestsIn,
  ownerOf,
  type Packages,
  packagesHere,
  partOf,
  partsOf,
} from "./parts.ts";

/** The packages of a product or app that others may use, and who. Everything else is called at its address. */
export const OFFERED: Record<string, "everyone" | string[]> = {
  "products/access/packages/client": "everyone",
  "products/access/packages/cli": ["apps/demo"],
  "products/doc-parser/packages/client": ["products/brain", "apps/demo"],
  "products/harness/packages/client": ["apps/demo"],
  "products/harness/packages/core": ["apps/demo"],
  "products/harness/packages/harnesses": ["apps/demo"],
  "products/harness/packages/server": ["apps/demo"],
};
/** What one part must never have, and why. */
// Until the packages have their new name, both count.
const NEVER: [part: string, name: string, why: string][] = [
  "@agent-kit/product",
  "@miso-agent-stack/product",
].map((name) => [
  "products/mail",
  name,
  "Mail has no tools for AI, because of Google's rules on access to mail",
]);
/** What is found although no package.json names it: modules that a build tool makes, and names of a tsconfig. */
const MADE = /^(virtual:|cloudflare:|bun:|#|\/|https?:|data:|vite\/client$)/;
const KITS_TESTS = /^(tests|evals|scripts|standard)\//;

type Problem = [path: string, says: string];
const manifestOf = (folder: string) => (folder === "." ? "package.json" : `${folder}/package.json`);
const say = (folder: string) => (folder === "." ? "Kit" : folder);
const nameOf = (wanted: string) => wanted.split("/", wanted.startsWith("@") ? 2 : 1).join("/");

/** Whether a file or package of the part `from` may use the package `to`. */
function crossing(from: string, to: string): string | undefined {
  const there = partOf(to);
  if (from === there || isShared(to)) return;
  if (isShared(from))
    return `Shared code must not use ${say(to)}. Let the caller pass in what differs.`;
  const open = OFFERED[to];
  if (open === "everyone" || open?.includes(from)) return;
  return `${say(from)} must not use ${to === "." ? "Kit itself" : to}. Move what both need into packages/, or call the product at its address.`;
}

/** `texts` has the text of each file with code. */
export function broken(all: Packages, texts: Map<string, string>): Problem[] {
  const problems: Problem[] = [];
  const folders = new Map([...all].map(([folder, { manifest }]) => [manifest.name, folder]));
  for (const [folder, { manifest, uses }] of all) {
    const path = manifestOf(folder);
    const twice = folders.get(manifest.name);
    if (!manifest.name || twice !== folder)
      problems.push([
        path,
        `Give it a name of its own. ${twice ?? "Nothing"} has ${manifest.name} too.`,
      ]);
    for (const used of uses) {
      const wrong = crossing(partOf(folder), used);
      if (wrong) problems.push([path, wrong]);
      // Whoever takes an open package gets what it uses. So that has to be open as well.
      const { name } = all.get(used)?.manifest ?? {};
      if (
        folder in OFFERED &&
        !isShared(used) &&
        !(used in OFFERED) &&
        !manifest.devDependencies?.[name ?? ""] &&
        partOf(used) === partOf(folder) &&
        !isBundled(manifest)
      )
        problems.push([
          path,
          `Others may use this package, but not ${used}, which it needs. Name both in OFFERED of scripts/borders.ts, or neither.`,
        ]);
    }
    for (const kind of ["dependencies", "devDependencies", "optionalDependencies"] as const)
      for (const [name, wanted] of Object.entries(manifest[kind] ?? {})) {
        if (folders.has(name) && wanted !== "workspace:*")
          problems.push([
            path,
            `Write "workspace:*" for ${name}, so that everyone uses the code that is here.`,
          ]);
        if (name === FOR_TESTS && kind !== "devDependencies")
          problems.push([
            path,
            `Move ${name} to devDependencies. It is for tests, and does not ship.`,
          ]);
        for (const [part, never, why] of NEVER)
          if (part === partOf(folder) && name === never)
            problems.push([path, `Remove ${name}. ${why}.`]);
      }
    const root = all.get(partOf(folder))?.manifest;
    if (partOf(folder) !== "." && manifest.version && root && manifest.version !== root.version)
      problems.push([
        path,
        `Its version is ${manifest.version}, and that of ${partOf(folder)} is ${root.version}. All packages of a product are released together, with one number.`,
      ]);
  }
  for (const way of circles(all))
    problems.push([
      manifestOf(way[0] ?? "."),
      `This goes round in a circle: ${way.join(" -> ")}. Nothing can be built first.`,
    ]);

  for (const [path, text] of texts) {
    const owner = ownerOf(all, path);
    if (owner === undefined) continue;
    const from = partOf(path);
    const isTool = isTest(path) || /["'](vitest|node:test)["']/.test(text);
    const found: Problem[] = [];
    const look = (wanted: string) => {
      if (wanted.startsWith(".")) {
        const target = posix.join(posix.dirname(path), wanted);
        const to = partOf(target);
        if (
          to === from &&
          owner in OFFERED &&
          posix.relative(owner, target).startsWith("..") &&
          !isTool
        )
          found.push([
            path,
            `Others may use this package, so it must not reach out of its folder to ${target}.`,
          ]);
        if (to === from) return;
        if (isShared(to))
          found.push([
            path,
            `Import ${all.get(to)?.manifest.name ?? to} by its name, and not by its path.`,
          ]);
        else
          found.push([
            path,
            crossing(from, to) ?? `Import ${to} by its name, and not by its path.`,
          ]);
        return;
      }
      const name = nameOf(wanted);
      if (isBuiltin(wanted) || MADE.test(wanted) || name === all.get(owner)?.manifest.name) return;
      const to = folders.get(name);
      const wrong = to !== undefined && crossing(from, to);
      if (wrong) found.push([path, wrong]);
      else if (name === FOR_TESTS && !isTool)
        found.push([path, `Use ${name} in tests only. It does not ship, so this would not start.`]);
      else if (!isNamed(all, owner, name, isTool))
        found.push([path, `Add ${name} to ${manifestOf(owner)}. It is found here only by luck.`]);
    };
    for (const [, wanted = ""] of text.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"'\n]+)["']/g,
    ))
      look(wanted);
    // The quick look also finds imports in texts and comments. So where it says something, the file is taken apart.
    if (!found.length) continue;
    const real = new Set(importsIn(strip(text)).map(({ wanted }) => wanted));
    found.length = 0;
    for (const wanted of real) look(wanted);
    problems.push(...found);
  }
  return problems;
}
const isTest = (path: string) =>
  /(^|\/)(tests?|e2e|evals|checks|scripts)\/|\.(test|spec|testing|config|cases)\.|(^|\/)build\.[cm]?[jt]s$/.test(
    path,
  );
/** A package whose build puts all it needs into one file brings nothing along. */
const isBundled = (manifest: { scripts?: Record<string, string> }) =>
  /\besbuild\b.*--bundle\b/.test(manifest.scripts?.build ?? "");
/** The package.json of the file itself has to name what ships. For tests and tools also the one of the whole part counts. */
function isNamed(all: Packages, owner: string, name: string, isTool: boolean) {
  return [owner, ...(isTool ? [partOf(owner)] : [])].some((folder) => {
    const { dependencies, devDependencies, peerDependencies, optionalDependencies } =
      all.get(folder)?.manifest ?? {};
    const given = {
      ...dependencies,
      ...devDependencies,
      ...peerDependencies,
      ...optionalDependencies,
    };
    return name in given || `@types/${name.replace(/^@/, "").replace("/", "__")}` in given;
  });
}
/** What the repository has once, at the top. In a part nothing reads it, and somebody would change the wrong one. */
const ONCE =
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|pnpm-workspace\.yaml|\.npmrc|\.nvmrc|\.node-version|\.?renovate\.json5?|dependabot\.ya?ml)$|^[^/]+\/[^/]+\/(\.github\/|scripts\/(standard|bench)\.mjs$)|(^|\/)vendor\/.*\.tgz$/;
/** The steps of Office that our own workflows call. */
const ACTIONS = "products/office/.github/actions/";

/** Folders that nothing would look at, and files that nothing would read. */
export function unseen(files: string[], all: Packages, workspace: string): Problem[] {
  const problems: Problem[] = [];
  const parts = partsOf(all);
  const isLinked = linkedBy(workspace);
  for (const part of new Set(
    files.filter((path) => /^(packages|products|apps)\/[^/]+\//.test(path)).map(partOf),
  ))
    if (!parts.has(part))
      problems.push([
        part,
        "Add a package.json with a `check` script, and the folder to pnpm-workspace.yaml. Nothing looks at this folder.",
      ]);
  for (const path of files.filter((path) => /^(packages|products|apps)\/[^/]+$/.test(path)))
    problems.push([path, "Put it into the folder of a part. Nothing looks at it here."]);
  for (const path of files)
    if (
      partOf(path) !== "." &&
      ONCE.test(path) &&
      !path.startsWith(ACTIONS) &&
      !/(^|\/)fixtures\//.test(path) &&
      !APART.some((folder) => path.startsWith(`${folder}/`))
    )
      problems.push([
        path,
        "Remove it. The repository has this once, at the top, and reads no other.",
      ]);
  for (const path of manifestsIn(files))
    if (!isLinked(posix.dirname(path)) && !APART.includes(posix.dirname(path)))
      problems.push([
        path,
        "Name its folder in pnpm-workspace.yaml. Without that it gets no versions of the lockfile, and no rule holds in it.",
      ]);
  return problems;
}

/**
 * What an image copies and is not here. Else only the build of that image says so, and that takes minutes. `images` are
 * those that are built at the top of the repository.
 */
export function uncopied(files: string[], images: Map<string, string>): Problem[] {
  const here = (wanted: string) =>
    files.some(
      (path) => posix.matchesGlob(path, wanted) || posix.matchesGlob(path, `${wanted}/**`),
    );
  return [...images].flatMap(([path, text]) =>
    [...text.replace(/\\\n/g, " ").matchAll(/^(?:COPY|ADD)\s+(?!.*--from=)(.+)$/gm)].flatMap(
      ([, words = ""]) =>
        words
          .split(/\s+/)
          .filter((word) => word && !word.startsWith("--"))
          .slice(0, -1)
          .map((wanted) => posix.normalize(wanted).replace(/\/$/, ""))
          .filter((wanted) => wanted !== "." && !/^\w+:/.test(wanted) && !here(wanted))
          .map((wanted): Problem => [path, `Do not copy ${wanted}. It is not in the repository.`]),
    ),
  );
}

if (import.meta.main) {
  if (process.argv[2]) process.chdir(process.argv[2]);
  const files = filesHere();
  const code = files.filter(
    (path) =>
      /\.[cm]?[jt]sx?$/.test(path) &&
      !/(^|\/)(vendor|fixtures|generated)\//.test(path) &&
      // The tests of Kit test the packages too, from inside. The pilot starts the products themselves.
      !(partOf(path) === "." && (KITS_TESTS.test(path) || path.startsWith("pilot/"))) &&
      !/^products\/[^/]+\/pilot\//.test(path),
  );
  const all = packagesHere(files);
  const problems = [
    ...unseen(files, all, readFileSync("pnpm-workspace.yaml", "utf8")),
    ...Object.keys(OFFERED)
      .filter((folder) => all.has(partOf(folder)) && !all.has(folder))
      .map((folder): Problem => ["scripts/borders.ts", `OFFERED names ${folder}, which is gone.`]),
    ...broken(all, new Map(code.map((path) => [path, readFileSync(path, "utf8")]))),
    ...uncopied(
      files,
      new Map(
        files
          .filter((path) => /^(products\/[^/]+\/)?Dockerfile$/.test(path))
          .map((path) => [path, readFileSync(path, "utf8")]),
      ),
    ),
  ];
  for (const [path, says] of problems) console.error(`${path}\n  ${says}`);
  console.error(
    problems.length
      ? `\n${problems.length} times something crosses a border.`
      : "Nothing crosses a border.",
  );
  process.exitCode = problems.length ? 1 : 0;
}
