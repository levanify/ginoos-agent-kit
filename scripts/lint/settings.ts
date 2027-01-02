/**
 * The settings of the linter for Kit and each product, made from the map in standard.json.
 * The rules themselves stand in `.oxlintrc.json` at the top. Here is only for which kind of code one does not hold.
 */
import { matchesGlob } from "node:path";

type Level = "error" | "off" | readonly ["error", ...(string | object)[]];
type Rules = Readonly<Record<string, Level>>;
export interface Override {
  readonly files: readonly string[];
  readonly excludeFiles?: readonly string[];
  readonly rules?: Rules;
}
export interface Config {
  readonly extends?: readonly string[];
  readonly ignorePatterns?: readonly string[];
  readonly categories?: Rules;
  readonly settings?: unknown;
  readonly rules?: Rules;
  readonly overrides?: readonly Override[];
}
/** What standard.json says, and the folders of the shared packages. */
export interface Places {
  readonly map: readonly { readonly path: string; readonly kind: string }[];
  readonly old: readonly string[];
  readonly plain: readonly string[];
  /** Whether an entry of `plain` holds for this path. The standard says it, so that both read it in the same way. */
  readonly isPlain: (path: string) => boolean;
  readonly skip: readonly string[];
  readonly shared: readonly string[];
  /** Packages of this product that wrap unstable parts of Effect for the others. All other rules hold for them. */
  readonly wrapping?: readonly string[];
  readonly ownEdge?: string | undefined;
  /** Its pages are made with the JSX of the Kit, which writes text once. */
  readonly isText?: boolean;
  /** Its files of data are written by hand, and the linter reads them too. */
  readonly lintsData?: boolean;
}

const SETS = ["rules", "data", "services", "actions", "settings", "client"];
const INSIDE = [...SETS, "edge"];
const LAYERS = [...INSIDE, "pages", "views"];
/** For which kinds our own rules hold, if not for all code of a product. */
const KINDS: Readonly<Record<string, readonly string[]>> = {
  "kit/full-effect-names": LAYERS,
  "kit/no-catch-all": SETS,
  "kit/no-clock-in-rules": ["rules", "data"],
  "kit/no-database-die": LAYERS,
  "kit/no-detached-work": LAYERS,
  "kit/no-effect-promise": INSIDE,
  "kit/no-json-parse": INSIDE,
  "kit/no-or-die": LAYERS,
  "kit/no-promise-lock": INSIDE,
  "kit/no-run": INSIDE,
  "kit/no-throw": ["edge", "actions", "services", "settings"],
  "kit/no-throw-in-rules": ["rules", "data"],
};
const effect = (...names: readonly string[]) => names.map((name) => `effecttsgo/${name}`);
/** The rules about Effect that do not hold for a kind. */
const LOOSE: Readonly<Record<string, readonly string[]>> = {
  start: effect("strict-effect-provide", "schema-sync"),
  runtime: effect("strict-effect-provide", "extends-native-error"),
  // HttpClient of Effect is unstable. Inside `Effect.tryPromise` a request has a typed error and a signal that stops it.
  services: effect("global-fetch-in-effect"),
  client: effect("global-fetch-in-effect"),
  settings: effect("process-env", "process-env-in-effect"),
  // A date from a text is a value. `kit/no-clock-in-rules` refuses the clock.
  rules: effect("global-date"),
  data: effect("global-date"),
  views: effect("global-date"),
  // A browser may get a page without Effect.
  pages: effect(
    "async-function",
    "crypto-random-uuid",
    "extends-native-error",
    "global-console",
    "global-date",
    "global-fetch",
    "global-fetch-in-effect",
    "global-random",
    "global-timers",
    "missing-concurrency-option",
    "new-promise",
    "schema-sync",
    "strict-effect-provide",
  ),
};
/** What a rule in `plain` may have: it gives promises, and its errors are classes of JavaScript. */
const PLAIN_RULE = [
  ...effect("async-function", "new-promise", "extends-native-error"),
  "kit/no-json-parse",
  "kit/no-promise-lock",
  "kit/no-throw-in-rules",
];
/** The shared packages wrap these for the products, so they use them. */
const WRAPPED = [
  ...effect(
    "async-function",
    "crypto-random-uuid",
    "crypto-random-uuid-in-effect",
    "effect-fn-opportunity",
    "extends-native-error",
    "global-console",
    "global-console-in-effect",
    "global-fetch",
    "global-fetch-in-effect",
    "global-timers",
    "global-timers-in-effect",
    "leaking-requirements",
    "new-promise",
    // Products call `Database.layer`.
    "no-static-layer-on-service",
    "prefer-schema-tagged-error",
    "strict-effect-provide",
  ),
  ...Object.keys(KINDS).filter(
    (rule) => !/full-effect-names|clock-in-rules|database-die/.test(rule),
  ),
];

const under = (start: string, path: string) =>
  path === start || (start.endsWith("/") && path.startsWith(start));
const glob = (path: string) => (path.endsWith("/") ? `${path}**` : path);
const isOff = (level: Level | undefined) => level === "off";
/** The part of the top that says what holds in tests. */
export const forTests = (top: Config) =>
  top.overrides?.find(({ files }) => files.includes("**/tests/**")) ?? { files: [], rules: {} };
/** A folder or file whose name looks like a test. */
const isTest = (path: string) =>
  /(^|\/)(tests?|e2e|evals|checks|pilot)\/|\.(test|spec|testing)\./.test(path);
const closest = <Line extends { readonly path: string }>(lines: readonly Line[], path: string) =>
  lines
    .filter((line) => under(line.path, path))
    .toSorted((a, b) => b.path.length - a.path.length)[0];

/** The rules that are different in one place from those at the top. */
const rulesFor = (top: Config, places: Places, path: string): Rules => {
  const inTests = forTests(top).rules ?? {};
  const kind = closest(places.map, path)?.kind;
  if (kind === "tests") return inTests;
  const off = (rules: readonly string[]) =>
    Object.fromEntries(rules.map((rule): [string, Level] => [rule, "off"]));
  const loose = Object.keys(inTests).filter((rule) => isOff(inTests[rule]));
  if (kind === "script") return off(loose);
  const isPlain = places.isPlain(path);
  if (places.old.some((start) => under(start, path)) || (isPlain && kind !== "rules"))
    return off(loose.filter((rule) => /^(effecttsgo|kit)\//.test(rule)));
  const isShared = places.shared.some((start) => under(start, path));
  const isWrapping = places.wrapping?.some((start) => under(start, path));
  const about = {
    kind: kind ?? "",
    ...(path === places.ownEdge && { isOwnEdge: true }),
    ...((isShared || isWrapping) && { isShared: true }),
  };
  return {
    "kit/imports": ["error", about],
    ...off([
      ...(LOOSE[kind ?? ""] ?? []),
      ...Object.keys(KINDS).filter((rule) => kind && !KINDS[rule]?.includes(kind)),
      ...(isPlain ? PLAIN_RULE : []),
      ...(isShared ? WRAPPED : []),
    ]),
  };
};

/** What `overrides` has to say for the map, from the widest place to the closest, because the last one counts. */
export const overridesFor = (top: Config, places: Places): readonly Override[] => {
  const paths = [
    ...new Set([
      ...places.shared,
      ...(places.wrapping ?? []),
      ...places.map.map((line) => line.path),
      ...places.plain,
      ...places.old,
    ]),
  ].map((path) => ({ path }));
  const tests = forTests(top);
  const inTests = tests.files.filter((each) => !each.includes(".config."));
  const made = new Map<string, { depth: number; files: string[]; rest: Omit<Override, "files"> }>();
  for (const { path } of paths.toSorted((a, b) => a.path.length - b.path.length)) {
    const around = paths.filter((each) => each.path !== path && under(each.path, path));
    const outer = closest(around, path);
    const isFolder = path.endsWith("/");
    const here = rulesFor(top, places, path);
    // The name of a folder with code of the product can look like one of tests.
    const isNamed = isTest(path) && !isOff(here["kit/imports"]);
    const before = {
      ...(outer && rulesFor(top, places, outer.path)),
      ...(isNamed && tests.rules),
    };
    const rules: Record<string, Level> = {};
    for (const rule of [...Object.keys(before), ...Object.keys(here)].toSorted()) {
      const level = here[rule] ?? top.rules?.[rule] ?? "off";
      if (JSON.stringify(level) !== JSON.stringify(before[rule] ?? top.rules?.[rule]))
        rules[rule] = level;
    }
    if (!Object.keys(rules).length) continue;
    const isStrict = isFolder && !Object.values(rules).every(isOff);
    const rest = {
      ...(isStrict && {
        excludeFiles: isNamed ? inTests.map((each) => `${path}${each}`) : inTests,
      }),
      rules,
    };
    const key = JSON.stringify([around.length, rest]);
    const same = made.get(key);
    if (same) same.files.push(glob(path));
    else made.set(key, { depth: around.length, files: [glob(path)], rest });
  }
  return [...made.values()]
    .toSorted((a, b) => a.depth - b.depth)
    .map(({ files, rest }) => ({ files: files.toSorted(), ...rest }));
};

/** What a program wrote, or comes from others. */
const LEFT_OUT = ["vendor", "dist", "reference", "fixtures", "generated"].map(
  (name) => `**/${name}/**`,
);
/** The rules that somebody wrote into the settings of a product: those that the top does not know. */
const isOwn = (top: Config, rules: Rules = {}) =>
  Object.keys(rules).length > 0 && Object.keys(rules).every((rule) => !top.rules?.[rule]);
/** The whole file. What a product added itself stays: its own plugin, and rules that the top does not know. */
export const settingsFor = (
  top: Config,
  places: Places,
  now: Config & { readonly jsPlugins?: unknown },
  isKit: boolean,
) => {
  const base = isKit ? "./" : "../../";
  const own = now.overrides?.filter(({ rules }) => isOwn(top, rules)) ?? [];
  return {
    $schema: `${base}node_modules/oxlint/configuration_schema.json`,
    extends: [`${base}.oxlintrc.json`],
    ignorePatterns: [
      ...(isKit ? ["products/**", "apps/**", "scripts/standard.mjs"] : []),
      ...LEFT_OUT,
      "**/generated.*",
      "**/*.generated.*",
      ...(places.lintsData === true ? [] : ["**/*.data.*"]),
      ...places.skip.map(glob),
    ],
    ...(now.jsPlugins !== undefined && { jsPlugins: now.jsPlugins }),
    // `extends` does not bring them along.
    ...(top.settings !== undefined && { settings: top.settings }),
    ...(isOwn(top, now.rules) && { rules: now.rules }),
    overrides: [
      ...overridesFor(top, places),
      // React needs a `key` to change a list. Text that is written once has none.
      ...(places.isText
        ? [{ files: ["**/*.tsx"], rules: { "react/jsx-key": "off" } as const }]
        : []),
      ...own,
    ],
  };
};
/** The rules of a product that are not errors. Only for one that the product has itself may a folder be left out. */
export const looseIn = ({ rules = {}, overrides = [] }: Config, top: Config): readonly string[] => {
  const isError = (level: Level | undefined) => level === "error" || level?.[0] === "error";
  return [
    rules,
    ...overrides.filter((each) => isOwn(top, each.rules)).map((each) => each.rules ?? {}),
  ]
    .flatMap((each) => Object.entries(each))
    .filter(([rule, level]) => !isError(level) && !isError(rules[rule]))
    .map(([rule]) => rule);
};

/** The rules that do not hold for one file of the product, for the planted mistakes of the standard. */
export const looseAt = (top: Config, made: Config, path: string): readonly string[] => {
  const levels = { ...top.rules };
  for (const { files, excludeFiles = [], rules } of [
    ...(top.overrides ?? []),
    ...(made.overrides ?? []),
  ])
    if (
      files.some((each) => matchesGlob(path, each)) &&
      !excludeFiles.some((each) => matchesGlob(path, each))
    )
      Object.assign(levels, rules);
  return Object.keys(levels).filter((rule) => isOff(levels[rule]));
};

/** What the top on `main` demands, and no longer does here. */
export const loosened = (before: Config, now: Config): readonly string[] => {
  const found: string[] = [];
  const compare = (where: string, was: Rules = {}, is: Rules = {}) => {
    for (const [rule, level] of Object.entries(was))
      if (!isOff(level) && JSON.stringify(is[rule]) !== JSON.stringify(level))
        found.push(`${rule}${where}`);
  };
  compare("", before.categories, now.categories);
  compare("", before.rules, now.rules);
  for (const { files, rules = {} } of now.overrides ?? []) {
    const was = before.overrides?.find(
      (each) => JSON.stringify(each.files) === JSON.stringify(files),
    );
    for (const [rule, level] of Object.entries(rules))
      if (isOff(level) && !isOff(was?.rules?.[rule]) && !isOff(before.rules?.[rule] ?? "off"))
        found.push(`${rule} in ${files.join(", ")}`);
    compare(` in ${files.join(", ")}`, was?.rules, rules);
  }
  return found;
};

/** The unstable parts of Effect that a shared package, or one of a product, wraps for the products. */
const UNSTABLE: Readonly<Record<string, readonly string[]>> = {
  "packages/product/": [
    "effect/ai",
    "effect/crypto",
    "effect/http",
    "effect/http-api",
    "effect/persistence",
    "effect/rpc",
    "effect/schema",
    "effect/sql",
    "effect/workflow",
    "effect/FileSystem",
    "effect/Path",
    "effect/PlatformError",
    "effect/Schema",
  ],
  "packages/database/": [
    "effect/crypto",
    "effect/persistence",
    "effect/sql",
    "@effect/sql-pg",
    "@effect/sql-pglite",
  ],
  "products/access/packages/client/": ["effect/http"],
};
export const SHARED = Object.keys(UNSTABLE).filter((folder) => folder.startsWith("packages/"));
/** The packages of one product that wrap unstable parts, as paths from its own folder. */
export const wrappingIn = (product: string): readonly string[] =>
  Object.keys(UNSTABLE)
    .filter((folder) => folder.startsWith(`${product}/`))
    .map((folder) => folder.slice(product.length + 1));
/** What some code of a product may use. `kit/imports` says which code. */
const ALLOWED = [
  "effect/http",
  "effect/reactivity",
  "effect/testing",
  "@effect/atom-react",
  "@effect/platform-bun",
  "@effect/platform-node",
  "@effect/vitest",
];
/**
 * `effect.json` at the top. The linter has the rules about Effect, so the compiler does not repeat them.
 * Only the list of unstable parts is still read from here, because the linter has no place for it.
 */
const effectWith = (folders: readonly string[]) => ({
  compilerOptions: {
    plugins: [
      {
        name: "@effect/language-service",
        diagnostics: false,
        allowedUnstableApis: ALLOWED,
        overrides: folders.map((folder) => ({
          include: [`${folder}**/*`],
          options: { allowedUnstableApis: [...new Set([...(UNSTABLE[folder] ?? []), ...ALLOWED])] },
        })),
      },
    ],
  },
});
export const EFFECT = effectWith(Object.keys(UNSTABLE));
/** As the file is until its new form is on `main`. Until then both are right. */
export const OLD_EFFECT = effectWith(SHARED);
