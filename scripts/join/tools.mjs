#!/usr/bin/env node
/**
 * Changes one product from its old linter and formatter to those at the top. It does what needs no thought, in steps:
 *   node scripts/join/tools.mjs products/mail format   formats the code, as a commit of its own
 *   node scripts/join/tools.mjs products/mail change   the settings, package.json and the catalogue
 *   node scripts/join/tools.mjs products/mail repair   what the linter repairs by itself, and the layers of services
 *   node scripts/join/tools.mjs products/mail must     `value!` of tests and evals becomes `must(value)`
 *   node scripts/join/tools.mjs products/mail left     what is left, with the rule that has most places first
 * Delete this file when no product has a biome.json any more.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { formatted } from "./formatted.mjs";

const [given = "", step = ""] = process.argv.slice(2);
const folder = given.replace(/\/$/, "");
const STEPS = { format, change, repair, must, left };
if (
  !/^(products|apps)\/[\w-]+$/.test(folder) ||
  !existsSync(join(folder, "package.json")) ||
  !STEPS[step]
)
  throw new Error(
    "Name one product and a step: node scripts/join/tools.mjs products/mail format|change|repair|must|left",
  );
const at = (path) => join(folder, path);
const LINT = "effect-tsgo oxlint --type-aware --type-check";
const git = (...words) => execFileSync("git", words, { encoding: "utf8", maxBuffer: 1e9 }).trim();
const files = () =>
  git("ls-files", "--cached", "--others", "--exclude-standard", "--", folder)
    .split("\n")
    .filter((path) => path && existsSync(path));
/** A JSON file that may have comments, and commas at the end. Text in quotes stays as it is. */
const read = (path) =>
  JSON.parse(
    readFileSync(path, "utf8")
      .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, quoted = "") => quoted)
      .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[\]}])/g, (_, quoted = "") => quoted),
  );
const write = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const look = (title, lines) => {
  if (lines.length) console.log(`\n${title}\n${lines.map((each) => `  ${each}`).join("\n")}`);
};

function format() {
  if (git("status", "--porcelain"))
    throw new Error("Commit what you have first. This step makes a commit that only formats.");
  formatted(folder);
  const name = folder.split("/")[1];
  git("commit", "--quiet", "--all", "--message", `style(${name}): format with oxfmt`);
  const BLAME = ".git-blame-ignore-revs";
  const text = readFileSync(BLAME, "utf8");
  const mark = `# ${folder}\n`;
  const hash = `${git("rev-parse", "HEAD")}\n`;
  writeFileSync(BLAME, text.includes(mark) ? text.replace(mark, mark + hash) : text + mark + hash);
  git(
    "commit",
    "--quiet",
    "--all",
    "--message",
    `chore(${name}): leave the formatting out of git blame`,
  );
  console.log(
    "Two commits are made. From here on never rebase this branch: the hash would be a wrong one. Merge instead.",
  );
}

/** What Biome calls `noRestrictedImports` and so on, in the words of oxlint. */
function carried(rules = {}) {
  const found = {};
  const lost = [];
  for (const [group, each] of Object.entries(rules)) {
    if (typeof each !== "object") continue;
    for (const [name, value] of Object.entries(each)) {
      const level = typeof value === "string" ? value : value.level;
      const { paths = {}, patterns = [], deniedGlobals = {} } = value.options ?? {};
      if (name === "noRestrictedImports")
        found["eslint/no-restricted-imports"] =
          level === "off"
            ? "off"
            : [
                "error",
                {
                  paths: Object.entries(paths).map(([path, why]) =>
                    typeof why === "string" ? { name: path, message: why } : { name: path, ...why },
                  ),
                  patterns,
                },
              ];
      else if (name === "noRestrictedGlobals")
        found["eslint/no-restricted-globals"] =
          level === "off"
            ? "off"
            : [
                "error",
                ...Object.entries(deniedGlobals).map(([name, message]) => ({ name, message })),
              ];
      else if (name === "noNodejsModules" && level !== "off")
        found["import/no-nodejs-modules"] = "error";
      else if (name === "noProcessGlobal" && level !== "off")
        (found["eslint/no-restricted-globals"] ??= ["error"]).push({
          name: "process",
          message: "This also runs where there is no Node.",
        });
      else if (name === "noDangerouslySetInnerHtml" && level !== "off")
        found["react/no-danger"] = "error";
      else if (name === "noConsole" && level !== "off") found["eslint/no-console"] = "error";
      else lost.push(`${group}/${name}: ${JSON.stringify(value)}`);
    }
  }
  return { rules: found, lost };
}
const TOP = new Set(
  [...readFileSync(".oxlintrc.json", "utf8").matchAll(/^ {4}"([\w-]+\/[\w-]+)":/gm)].map(
    ([, name]) => name,
  ),
);
/** With the name of its group, as the top writes it. */
const full = (name) => (name.includes("/") ? name : `eslint/${name}`);

function change() {
  const notes = [];
  const overrides = [];
  const own = {};
  const keep = (rules, where) => {
    for (const [name, value] of Object.entries(rules))
      if (!TOP.has(full(name)) && value !== "off") own[full(name)] = value;
      else if (TOP.has(full(name)) && value === "off")
        notes.push(`${where}: ${name} was off. At the top it is decided for all.`);
  };
  for (const path of ["biome.json", "biome.jsonc"].map(at).filter(existsSync)) {
    const { files: which, linter, overrides: parts = [], plugins = [] } = read(path);
    const { rules, lost } = carried(linter?.rules);
    Object.assign(own, rules);
    notes.push(
      ...lost
        .filter((each) => /"off"/.test(each))
        .map((each) => `${each} At the top it is decided for all.`),
    );
    const notTaken = lost.filter(
      (each) =>
        !/"off"/.test(each) &&
        !/noUnused|noFloatingPromises|noMisusedPromises|useExhaustiveSwitchCases|noNonNullAssertion|noImportCycles|noExplicitAny|useImportExtensions|useImportType/.test(
          each,
        ),
    );
    notes.push(
      ...notTaken.map(
        (each) => `${each} Look for its name in oxlint: node_modules/.bin/oxlint --rules`,
      ),
    );
    for (const { includes = [], linter: inner } of parts) {
      const some = carried(inner?.rules);
      if (Object.keys(some.rules).length)
        overrides.push({
          files: includes.filter((each) => !each.startsWith("!")),
          ...(includes.some((each) => each.startsWith("!")) && {
            excludeFiles: includes
              .filter((each) => each.startsWith("!"))
              .map((each) => each.slice(1)),
          }),
          rules: some.rules,
        });
      notes.push(...some.lost.map((each) => `for ${includes.join(", ")}: ${each}`));
    }
    for (const each of plugins)
      notes.push(
        `${typeof each === "string" ? each : `${each.path} for ${each.includes}`} has to become a rule of oxlint. The guide shows how.`,
      );
    const without = (which?.includes ?? []).filter((each) => /^!/.test(each));
    if (without.length) notes.push(`These were left out: ${without.join(" ")}`);
  }
  const config = at(".oxlintrc.json");
  const isOld =
    existsSync(config) && !readFileSync(config, "utf8").includes('"../../.oxlintrc.json"');
  if (isOld) {
    const old = read(config);
    keep(old.rules ?? {}, "all");
    for (const { files: which, rules = {} } of old.overrides ?? []) {
      const all = Object.entries(rules).map(([name, value]) => [full(name), value]);
      // What is off here matters only for a rule that this product still has by itself.
      const some = all.filter(([name, value]) => !TOP.has(name) && (value !== "off" || own[name]));
      if (some.length) overrides.push({ files: which, rules: Object.fromEntries(some) });
      const off = all.filter(([name, value]) => TOP.has(name) && value === "off");
      if (off.length)
        notes.push(
          `for ${which.join(", ")} these were off: ${off.map(([name]) => name).join(", ")}. At the top it is decided for all.`,
        );
    }
    if (old.ignorePatterns?.length)
      notes.push(`These were left out: ${old.ignorePatterns.join(" ")}`);
  }
  for (const path of [
    "biome.json",
    "biome.jsonc",
    ".prettierrc",
    ".prettierrc.json",
    ".prettierignore",
    "effect.json",
  ])
    rmSync(at(path), { force: true });
  if (isOld || !existsSync(config))
    write(config, {
      extends: ["../../.oxlintrc.json"],
      ...(Object.keys(own).length && { rules: own }),
      ...(overrides.length && { overrides }),
    });

  const manifest = read(at("package.json"));
  const { scripts } = manifest;
  for (const name of ["@biomejs/biome", "prettier", "@effect/tsgo", "oxlint", "oxlint-tsgolint"])
    delete manifest.devDependencies?.[name];
  /** What `lint` did besides, such as `knip`. */
  const besides = (scripts.lint ?? "")
    .split(" && ")
    .filter((each) => each && !/\b(biome|prettier|oxlint)\b/.test(each));
  scripts.lint = LINT;
  // Some call it `fix`, and that one becomes `oxfmt` below.
  if (!scripts.fix) scripts.format = "oxfmt";
  const gone = ["format:check", "typecheck", "check:format"];
  /** What the type check did first, such as a build that the tests read. */
  const ahead = (scripts.typecheck ?? "")
    .split(" && ")
    .filter((each) => each && !/\btsc\b/.test(each));
  // A second type check, such as one for the page, has a tsconfig of its own that the linter finds by itself.
  if (scripts.typecheck)
    notes.push(
      `typecheck was \`${scripts.typecheck}\`. Each tsconfig.json covers the code beside and below it. Code that none covers has no types.`,
    );
  for (const name of gone) delete scripts[name];
  for (const [name, text] of Object.entries(scripts)) {
    const kept = text
      .split(" && ")
      .filter(
        (each) =>
          !/\b(biome|prettier)\b/.test(each) &&
          !gone.some((old) => new RegExp(`^(pnpm|npm)( run)? ${old}$`).test(each)),
      );
    if (name === "check") {
      const lint = kept.findIndex((each) => /^(pnpm|npm)( run)? lint$/.test(each));
      kept.splice(lint === -1 ? 1 : lint, 0, ...ahead, "oxfmt --check");
      const next = kept.indexOf("oxfmt --check") + 1;
      if (lint === -1) kept.splice(next, 0, "pnpm run lint");
      kept.splice(next + 1, 0, ...besides);
    }
    // Nothing else is left of a script such as `fix`.
    scripts[name] = kept.join(" && ") || "oxfmt";
  }
  write(at("package.json"), manifest);

  // The names are enough. A test compares them with the code.
  if (existsSync(at("catalogue.json"))) {
    write(
      at("catalogue.json"),
      Object.fromEntries(
        Object.entries(read(at("catalogue.json"))).map(([kind, entries]) => [
          kind,
          Array.isArray(entries) ? entries : Object.keys(entries),
        ]),
      ),
    );
    const readers = files().filter(
      (path) =>
        /\.(ts|tsx|mjs|js)$/.test(path) && /catalogue\.json/.test(readFileSync(path, "utf8")),
    );
    notes.push(
      `catalogue.json has lists of names now. These read it: ${readers.join(", ") || "nobody, and that is a mistake"}`,
    );
  }
  for (const path of files().filter((each) => /(^|\/)tsconfig[^/]*\.json$/.test(each))) {
    const text = readFileSync(path, "utf8");
    const up = relative(dirname(path), ".");
    writeFileSync(path, text.replace(/"(\.\.?\/)+effect\.json"/g, `"${up}/effect.json"`));
  }
  const elsewhere = files().filter(
    (path) =>
      !/\.(md|json)$|(^|\/)(catalogue|pnpm-lock)/.test(path) &&
      /\bbiome\b|\bprettier\b|effect\.json|\btypecheck\b/.test(readFileSync(path, "utf8")),
  );
  if (elsewhere.length)
    notes.push(`These name an old tool or effect.json: ${elsewhere.join(", ")}`);
  git("add", "--all", folder);
  spawnSync(process.execPath, ["../../scripts/standard.mjs", "--write"], {
    cwd: folder,
    stdio: "inherit",
  });
  formatted(folder);
  look("Look at these:", notes);
  console.log("\nNext: pnpm install, commit, and the step `repair`.");
}

function lint(...words) {
  const { stdout, stderr } = spawnSync(
    join(process.cwd(), "node_modules/.bin/effect-tsgo"),
    ["oxlint", "--type-aware", "--type-check", "--format=unix", ...words],
    { cwd: folder, encoding: "utf8", maxBuffer: 1e9 },
  );
  const found = [...stdout.matchAll(/^(.+?):(\d+):(\d+): (.*) \[Error\/(.+)\]$/gm)].map(
    ([, path, line, column, message, rule]) => ({
      path: at(path),
      line: Number(line),
      column: Number(column),
      message,
      rule,
    }),
  );
  if (!found.length && !/Found 0 warnings and 0 errors|^$/.test(stdout.trim()))
    throw new Error(stdout + stderr);
  return found;
}

/** The names that Biome's comments have, in the words of oxlint. The others were for rules that nobody has any more. */
const SILENT = {
  "lint/a11y/useFocusableInteractive": "jsx-a11y/interactive-supports-focus",
  "lint/a11y/useKeyWithClickEvents": "jsx-a11y/click-events-have-key-events",
  "lint/suspicious/noImportCycles": "import/no-cycle",
  "lint/suspicious/noExplicitAny": "typescript/no-explicit-any",
  "lint/suspicious/noControlCharactersInRegex": "eslint/no-control-regex",
  "lint/security/noDangerouslySetInnerHtml": "react/no-danger",
};
/**
 * What the linter may repair by itself. Each says the same in another way. Others change what the code does: for a
 * `switch` that misses a case it writes one that throws, and for a forgotten promise a `void`.
 */
const SAFE = [
  ...[
    "all-of-map-to-for-each",
    "catch-to-or-else-succeed",
    "deterministic-keys",
    "effect-succeed-with-undefined",
    "instance-of-schema",
    "prefer-typed-schema-decoder",
    "schema-number",
    "suspend-fail-to-fail-sync",
    "unnecessary-fail-yieldable-error",
    "unnecessary-typeof-type",
    "yield-in-call-argument",
  ].map((name) => `effecttsgo/${name}`),
  "typescript/await-thenable",
  "typescript/no-duplicate-type-constituents",
  "typescript/no-meaningless-void-operator",
  "typescript/no-unnecessary-type-assertion",
  "typescript/no-useless-default-assignment",
  "unicorn/no-useless-fallback-in-spread",
  "eslint/prefer-const",
].flatMap((rule) => ["-D", rule]);
function repair() {
  const renamed = [];
  for (const path of files().filter((each) => /\.(ts|tsx|js|mjs)$/.test(each))) {
    const before = readFileSync(path, "utf8");
    const after = before.replace(/biome[-]ignore (lint\/[\w/]+): */g, (all, name) => {
      const rule = SILENT[name];
      if (!rule) renamed.push(`${path}  ${name}`);
      return rule ? `oxlint-disable-next-line ${rule} -- ` : all;
    });
    if (after !== before) writeFileSync(path, after);
  }
  const first = lint().length;
  layers(lint().filter(({ rule }) => rule === "effecttsgo(no-static-layer-on-service)"));
  // One pass repairs one thing in a place. What one finds may be new for the next.
  let before = Infinity;
  for (let now = first, round = 0; now < before && round < 8; round++) {
    before = now;
    now = lint("-A", "all", ...SAFE, "--fix-suggestions").length;
  }
  // The linter writes `Schema.is(...)`, and not the import.
  for (const path of files().filter((each) => /\.tsx?$/.test(each))) {
    const text = readFileSync(path, "utf8");
    if (!/\bSchema\.is\(/.test(text)) continue;
    const [all = "", names = ""] = /^import \{([^}]*)\} from "effect";$/m.exec(text) ?? [];
    if (/(?<!type )\bSchema\b/.test(names)) continue;
    const more = `import { ${names
      .replace(/\btype Schema\b,?/, "")
      .trim()
      .replace(/,$/, "")}${names.trim() && ", "}Schema } from "effect";`;
    const first = /^import /m.exec(text)?.index ?? 0;
    writeFileSync(
      path,
      all ? text.replace(all, more) : `${text.slice(0, first)}${more}\n${text.slice(first)}`,
    );
  }
  formatted(folder);
  const names = files()
    .filter((path) => /\.(ts|tsx)$/.test(path))
    .flatMap((path) => {
      // Only the lines that are new here, and not those that only moved.
      const lines = git("diff", "--unified=0", "--", path).split("\n");
      const was = new Set(
        lines.filter((each) => each[0] === "-").map((each) => each.slice(1).trim()),
      );
      return lines.flatMap((each) => {
        const [, name] = /^\+ .*const (value|result|\w+_\d+) = yield\*/.exec(each) ?? [];
        return name && !was.has(each.slice(1).trim()) ? [`${path}  ${name}`] : [];
      });
    });
  look("Comments for Biome without a partner. Remove each, and see what the linter says:", renamed);
  look("Give these a name that says what it is:", names);
  console.log(
    `\n${first} places before, ${lint().length} now. Read the whole difference: a repair of the linter can change what the code does.`,
  );
}

/** `static readonly layer = ...` of a service becomes `export const notesLayer = ...` beside it, with all who use it. */
function layers(found) {
  const moved = [];
  for (const path of new Set(found.map((each) => each.path))) {
    const lines = readFileSync(path, "utf8").split("\n");
    const starts = found
      .filter((each) => each.path === path)
      .map(({ line }) => line - 1)
      .toSorted((a, b) => b - a);
    for (const start of starts) {
      const [, member] = /^ {2}static (?:readonly )?(\w+)\b/.exec(lines[start]) ?? [];
      let top = start;
      while (!/^(export )?class /.test(lines[top] ?? "") && top > 0) top--;
      const [, name] = /class (\w+)/.exec(lines[top] ?? "") ?? [];
      let open = 0;
      let end = start - 1;
      do {
        const bare = (lines[++end] ?? "").replace(
          /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/.*|^ *\/?\*.*/g,
          "",
        );
        open += (bare.match(/[([{]/g) ?? []).length - (bare.match(/[)\]}]/g) ?? []).length;
      } while (end < lines.length && !(open === 0 && /;$/.test(lines[end])));
      let close = end;
      while (close < lines.length && !/^\}/.test(lines[close])) close++;
      const body = lines.slice(start, end + 1).join("\n");
      if (!member || !name || close >= lines.length || /\bthis\b/.test(body)) {
        console.log(`By hand: ${path}:${start + 1}`);
        continue;
      }
      let from = start;
      while (/^ {2}(\/\*\*|\*| \*|\/\/)/.test(lines[from - 1] ?? "")) from--;
      const now = name[0].toLowerCase() + name.slice(1) + member[0].toUpperCase() + member.slice(1);
      const text = lines
        .slice(from, end + 1)
        .map((each) => each.replace(/^ {2}/, ""))
        .join("\n")
        .replace(/^static (readonly )?\w+/m, `export const ${now}`);
      lines.splice(close + 1, 0, text);
      lines.splice(from, end + 1 - from);
      moved.push({ name, member, now, path });
    }
    writeFileSync(path, lines.join("\n").replace(/ \{\n+\}\n/g, " {}\n"));
  }
  for (const path of files().filter((each) => /\.(ts|tsx)$/.test(each))) {
    const before = readFileSync(path, "utf8");
    let text = before;
    for (const { name, member, now, path: home } of moved) {
      const isHome = path === home;
      const passesOn = new RegExp(`export \\{[^}]*\\b${name}\\b[^}]*\\} from`);
      if (!isHome && passesOn.test(text))
        text = text.replace(passesOn, (all) =>
          all.replace(new RegExp(`\\b${name}\\b`), `${name}, ${now}`),
        );
      const use = new RegExp(`(?<![.\\w])${name}\\.${member}\\b`, "g");
      if (!use.test(text)) continue;
      const imports = new RegExp(`import \\{[^}]*(?<!type )\\b${name}\\b[^}]*\\} from`);
      // Another service can have the same name in another file.
      if (!isHome && !imports.test(text)) continue;
      text = text.replace(use, now);
      if (isHome) continue;
      const isLeft = new RegExp(`(?<![.\\w])${name}\\b`, "g");
      const [all] = imports.exec(text);
      const rest = text.replace(all, "");
      text = text.replace(
        all,
        all.replace(new RegExp(`\\b${name}\\b`), isLeft.test(rest) ? `${name}, ${now}` : now),
      );
    }
    if (text !== before) writeFileSync(path, text);
  }
  if (moved.length) console.log(`${moved.length} layers stand beside their services now.`);
  const named = files().filter((path) => {
    if (!path.endsWith(".md")) return false;
    const text = readFileSync(path, "utf8");
    return moved.some(({ name, member }) => text.includes(`${name}.${member}`));
  });
  look("These describe a layer by its old name:", named);
}

/** `found!.title` becomes `must(found).title`, where a test may fail with a sentence. In `src` it needs a thought. */
function must() {
  const { stdout } = spawnSync(
    join(process.cwd(), "node_modules/.bin/effect-tsgo"),
    ["oxlint", "-A", "all", "-D", "typescript/no-non-null-assertion", "--format=json"],
    { cwd: folder, encoding: "utf8", maxBuffer: 1e9 },
  );
  const found = Map.groupBy(JSON.parse(stdout).diagnostics, ({ filename }) => filename);
  let done = 0;
  for (const [path, places] of found) {
    if (!/(^|\/)(tests?|evals|e2e|checks)\/|\.test\./.test(path)) continue;
    const before = readFileSync(at(path));
    const edits = places.flatMap(({ labels: [{ span }] }) => {
      const end = span.offset + span.length;
      const text = before.subarray(span.offset, end).toString();
      // A method that is taken out of its object and then called would lose its `this`.
      if (
        !text.endsWith("!") ||
        (before.toString("utf8", end, end + 1) === "(" && /[.\]]/.test(text))
      )
        return [];
      done++;
      return [
        { from: span.offset, to: span.offset, text: "must(" },
        { from: end - 1, to: end, text: ")" },
      ];
    });
    let text = before;
    for (const { from, to, text: now } of edits.toSorted((a, b) => b.from - a.from || b.to - a.to))
      text = Buffer.concat([text.subarray(0, from), Buffer.from(now), text.subarray(to)]);
    let after = text.toString();
    if (edits.length && !/(function|const) must\b|import \{[^}]*\bmust\b/.test(before.toString()))
      after = after.replace(/^import /m, 'import { must } from "@agent-kit/testing";\nimport ');
    writeFileSync(at(path), after);
  }
  const manifest = read(at("package.json"));
  if (done && !manifest.devDependencies["@agent-kit/testing"]) {
    manifest.devDependencies["@agent-kit/testing"] = "workspace:*";
    write(at("package.json"), manifest);
  }
  formatted(folder);
  console.log(`${done} places changed. Next: pnpm install, and run the tests.`);
}

function left() {
  const byRule = Map.groupBy(lint(), ({ rule }) => rule);
  for (const [rule, places] of [...byRule].toSorted(([, a], [, b]) => b.length - a.length)) {
    console.log(`\n${places.length}  ${rule}\n    ${places[0].message}`);
    for (const { path, line, column } of places) console.log(`    ${path}:${line}:${column}`);
  }
  console.log(byRule.size ? "" : "Nothing is left.");
}

STEPS[step]();
