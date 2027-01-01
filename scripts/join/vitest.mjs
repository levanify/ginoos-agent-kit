#!/usr/bin/env node
/**
 * Changes the tests of one product from Node's own runner to Vitest. It does what needs no thought:
 *   node scripts/join/vitest.mjs products/mail
 * It names the places that are left. Delete this file when no product uses `node:test` any more.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatted } from "./formatted.mjs";

const folder = process.argv[2] ?? "";
if (!/^(products|apps)\/[\w-]+\/?$/.test(folder) || !existsSync(join(folder, "package.json")))
  throw new Error("Name one product: node scripts/join/vitest.mjs products/mail");

/** What Vitest calls in another way. */
const NAMES = { before: "beforeAll", after: "afterAll", suite: "describe" };
/** Each of these needs a look, with what to write in its place. */
const LEFT = [
  [
    /\b\w+\.test\(/,
    "Vitest has no test inside a test. Make each one a test, and share what they need.",
  ],
  [/\.mock\.property\(/, '`vi.spyOn(object, name, "get")`, or `vi.stubEnv` for a setting.'],
  [/\.mock\.(module|getter|setter)\(/, "See `kit/no-replaced-modules` and `vi.spyOn`."],
  [
    /\.mock\.(calls|callCount|restore|mockImplementation)/,
    "A spy of Vitest has `mock.calls`, where each call is its list of inputs.",
  ],
  [/\bskip: (?!true|false)/, "Only true or false. The reason goes into a comment."],
  [
    /\b(test|it|describe)\(.*\bconcurrency:/,
    "`concurrent: true`. Files run beside each other anyway.",
  ],
  [/\bt\.mock\b/, "`vi` has all of this: `vi.spyOn`, `vi.fn`, `vi.useFakeTimers`."],
  [/NODE_TEST_CONTEXT/, "Only for `node --test` inside `node --test`. Remove it."],
  [
    /(pass|fail) \\d/,
    "This reads what Node's runner prints. Vitest prints `Tests  12 passed (12)`.",
  ],
];

const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "--", folder],
  { encoding: "utf8", maxBuffer: 1e9 },
)
  .split("\n")
  .filter((path) => /\.(ts|tsx|mts|js|mjs)$/.test(path) && existsSync(path));
const left = [];
for (const path of files) {
  const before = readFileSync(path, "utf8");
  if (!/["']node:test["']/.test(before)) continue;
  let text = before;
  const wanted = new Set();
  text = text.replace(
    /import\s+(type\s+)?(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*["']node:test["'];?\n/,
    (_, isType, all, some = "") => {
      const names = some
        .split(",")
        .map((each) => each.trim())
        .filter(Boolean);
      if (all) names.push(all === "test" || all === "it" ? all : `test as ${all}`);
      for (const each of names) {
        // What it does is `vi` in Vitest, and that is added below.
        if (each === "mock") continue;
        const [name, as] = each.split(" as ");
        const now = NAMES[name] ?? name;
        wanted.add(isType ? `type ${now}` : as || now === name ? each : now);
      }
      return "@@IMPORT@@";
    },
  );
  for (const [name, now] of Object.entries(NAMES))
    if (wanted.has(now)) text = text.replace(new RegExp(`(?<![.\\w])${name}\\(`, "g"), `${now}(`);
  text = text
    .replace(/\b(t|test|context)\.after\(/g, "atEnd($1, ")
    .replace(/\bt\.diagnostic\(/g, "await t.annotate(")
    .replace(
      /\b(?:t\.)?mock\.method\(\s*([^,()]+),\s*("[^"]+"|'[^']+'),\s*/g,
      "vi.spyOn($1, $2).mockImplementation(",
    )
    .replace(
      /\b(?:t\.)?mock\.method\(\s*([^,()]+),\s*("[^"]+"|'[^']+'),?\s*\)/g,
      "vi.spyOn($1, $2)",
    )
    .replace(/\b(?:t\.)?mock\.fn\(/g, "vi.fn(")
    .replace(/\b(?:t\.)?mock\.timers\.enable\(\)/g, "vi.useFakeTimers()")
    .replace(/\b(?:t\.)?mock\.timers\.enable\(\{\s*apis:\s*/g, "vi.useFakeTimers({ toFake: ")
    .replace(/\b(?:t\.)?mock\.timers\.tick\(/g, "vi.advanceTimersByTime(")
    .replace(/\b(?:t\.)?mock\.timers\.runAll\(/g, "vi.runAllTimers(")
    .replace(/\b(?:t\.)?mock\.timers\.setTime\(/g, "vi.setSystemTime(")
    .replace(/\b(?:t\.)?mock\.timers\.reset\(/g, "vi.useRealTimers(");
  if (/\bvi\./.test(text)) wanted.add("vi");
  const ends = /\batEnd\(/.test(text) ? 'import { atEnd } from "@agent-kit/testing";\n' : "";
  const isOnlyTypes = [...wanted].every((each) => each.startsWith("type "));
  const names = [...wanted].join(", ");
  const own = `import ${isOnlyTypes ? `type { ${names.replaceAll("type ", "")} }` : `{ ${names} }`} from "vitest";\n`;
  text = text.replace("@@IMPORT@@", ends + own);
  writeFileSync(path, text);
  text.split("\n").forEach((line, at) => {
    for (const [pattern, why] of LEFT)
      if (pattern.test(line)) left.push(`${path}:${at + 1}  ${line.trim()}\n    ${why}`);
  });
}

const manifestPath = join(folder, "package.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const dev = { ...manifest.devDependencies };
Object.assign(dev, { "@agent-kit/testing": "workspace:*", vitest: "5.1.2" });
if (manifest.dependencies?.effect) dev["@effect/vitest"] = "4.2.3";
manifest.devDependencies = Object.fromEntries(
  Object.entries(dev).toSorted(([a], [b]) => (a < b ? -1 : 1)),
);
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
for (const [name, text] of Object.entries(manifest.scripts))
  if (/node [^&]*--test\b/.test(text))
    left.push(
      `${manifestPath}  "${name}": "${text}"\n    \`vitest run --project <group>\`, with the group in vitest.config.ts.`,
    );
if (!existsSync(join(folder, "vitest.config.ts"))) {
  writeFileSync(
    join(folder, "vitest.config.ts"),
    'import { tests } from "@agent-kit/testing/vitest";\n\nexport default tests({ unit: ["tests/*.test.ts"] });\n',
  );
  left.push(
    `${folder}/vitest.config.ts  Look whether these are all your tests. Each script of its own gets a group.`,
  );
}
formatted(folder);
console.log(left.length ? `\nLeft for you:\n${left.join("\n")}` : "\nNothing is left.");
