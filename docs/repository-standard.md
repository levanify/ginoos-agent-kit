# The standard

Agents write and maintain this repository, and nobody reads each change. Assume that the next agent sees only the files it opened, copies the nearest example and takes the shortest path that compiles. A change that looks right from one file must be right for the whole repository.

`scripts/standard.mjs` checks what can be checked, and `check` runs it first. Kit at the top and each folder in `products/` are judged alone, each with its own `standard.json`. What the repository has once is at the top, such as the lockfile, the version of Node, the workflows and the settings of Dependabot. `scripts/borders.ts` refuses it in a product.

## Prevent a mistake at the highest level that works

1. **Structure.** One owner for each piece of state, one supported way for each task. Delete the old way, because an agent will copy it.
2. **Types.** Make the wrong state impossible to write. Parse what comes from outside once, where it enters.
3. **Lint.** An error that names the file, type or function to use instead.
4. **Test.** What a user or an agent can observe. It fails when the behavior breaks, and not when only the code moves.
5. **Guide.** Only for judgment. Nothing fails when an agent skips it.

A mistake that happened twice gets a check, and the check is shown to fail on that mistake.

## What the check requires

| Rule | Why |
| --- | --- |
| `AGENTS.md` with `Where things go` and rules with an `Enforced by` column. `CLAUDE.md` points to it | One guide, read by every agent |
| One `check` command, which CI also runs, in a job named `check` | Done means the same everywhere |
| Pinned package manager, committed lockfile | Every agent gets the same tools |
| Actions of others at a commit, with the version as a comment | Whoever has a tag can move it, and it runs with our rights |
| The Node, TypeScript and Bun versions named in `standard.mjs`, and no corepack, which Node 26 does not have | One toolchain. An upgrade changes one file |
| Jobs on a pull request end within 10 minutes, and older runs are cancelled. Aim for less than 5 | An agent waits for them |
| `catalogue.json` | Nothing that others use can break or disappear unnoticed |
| Plain version numbers such as `0.3.0`, and no prereleases | Every release is newer than the last, and installs without a flag |
| Eight strict compiler settings | They catch what agents get wrong most |
| Tests take the browser from `CHROMIUM` | One setting works for every product |
| Lint errors for floating and misused promises, import cycles and `any` | They compile and fail later |
| No file and no export that nothing uses: `pnpm unused`, and at night also no package. `knip.json` holds the exceptions | An agent reads it, and copies it |
| A reason behind every silenced rule, and no skipped test | Silence hides the next mistake |
| At most 2,000 lines in a file. A longer one may only shrink | An agent reads all of it |
| With Effect: a map of the folders, and imports only between kinds that may use each other | A new file has one right place, and the logic cannot leak into the edge or a page |
| With Effect: one exact version, `effect-tsgo` as the type check, and `effect.json` as its settings | The compiler sees an effect that never runs and an error that nobody handles |
| With Effect: no pattern that hides an error or goes around a service, see [Effect in Agent Kit](effect.md) | They compile, and fail later |

`standard.json` holds what a product cannot meet yet: `maxLines` for long files, and `exceptions` with a rule, a reason and an `until` date. The check fails when an exception ends.

A product without Effect needs no map, and the rules for Effect do not look at it.

## One linter, one formatter

One command checks types, the rules about Effect, general rules and our own: `effect-tsgo oxlint --type-aware --type-check`.
The formatter is `oxfmt`, for code, JSON, YAML and CSS. Both are installed once, at the top, in exact versions that belong together.

**The rules stand once**, in `.oxlintrc.json` at the top. A rule is an error or it is off, and a comment says why one is off.
Our own rules are in `scripts/lint/`, each with good and bad code in `tests/lint.test.ts`. Each message says what to write instead.

**A product** has a small `.oxlintrc.json` that extends the top. `node ../../scripts/standard.mjs --write` makes it from the map: which
rules do not hold follows from the kind of the code, and nobody writes it by hand. A product can add a plugin of its own under `jsPlugins`,
and rules that the top does not have, under `rules` and `overrides`. Its `tsconfig.json` extends `../../effect.json`. Kit has `kit.oxlintrc.json`.

What `extends` of oxlint does: rules, categories, plugins, options and `overrides` come along, `ignorePatterns` does not. Patterns in
`overrides` count from the folder of the product. So the top has only patterns that mean the same everywhere, such as `**/tests/**`.

**One way to silence a rule**, for one line, one rule and with the reason:

```ts
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the library says `any` and means this
```

A silenced line where nothing is wrong is an error too. `kit/no-database-die` has no exception.

**What a product may have of its own** stands in its `standard.json`, each with the reason:

- `ownStyle`: its `.oxfmtrc.json` sets the width, the semicolons and the quotes, and nothing else. `check` still runs `oxfmt --check`.
- `lintParts`: a product that is too big for one run of the linter names the folders of each run, and `lint` is
  `node ../../scripts/lint/parts.ts`. The standard refuses a file with code that no part covers.
- `lintsData`: the linter reads its `*.data.*` files too, because people write them.

**To change a rule**, change the top. To loosen one, open a pull request that changes only the rules and says why. So nobody loosens a rule to
get other code through. A new version of `@effect/tsgo` can bring new rules. `tests/lint.test.ts` fails until each is listed.

**Each run proves itself.** With versions that do not belong together the linter once left files out and said that all was fine. So the
standard names the versions, and plants one mistake for each part of the linter in every `check`.

**Products that have not changed yet** keep `biome.json`, `effect.json` and the catalogue with titles, and are judged as before. Who has
changed cannot go back.
`node scripts/join/tools.mjs products/mail` does the part of the change that needs no thought, and says what is left.

## The folder map

`map` in `standard.json` gives each folder or file with code a kind and one sentence. The longest path counts, and a folder ends with `/`.

```json
{
  "map": [
    { "path": "src/notes.ts", "kind": "services", "holds": "reading and changing notes" },
    { "path": "src/rules/", "kind": "rules", "holds": "how a note changes" }
  ]
}
```

| Kind | What it is | May import |
| --- | --- | --- |
| `data` | Schemas, IDs and errors | data |
| `rules` | Plain functions, without Effect, clock or files | rules, data |
| `settings` | The one file of a package that reads settings | settings, data |
| `services` | Product logic, transactions, other systems | services, rules, data, settings |
| `actions` | What people and agents can do | actions, services, rules, data |
| `edge` | MCP, HTTP and commands | edge, actions, data, settings, views, client |
| `client` | What other programs call | client, rules, data |
| `pages`, `views` | Code in a browser, and pages that the server draws | their own kind, rules, data. Pages also use the client |
| `runtime` | The one file of a package between promises and Effect | everything |
| `start` | A file that starts a program | everything |
| `index` | A file with only export lines. An import through it counts for the file behind it | what it shows |
| `script`, `tests` | Tools and tests. Files in `tests/`, `*.test.ts` and `*.testing.ts` need no line | everything, and nothing that ships imports them |

- `node scripts/standard.mjs --write` makes the settings of the linter from it, and a table of at most ten lines in `AGENTS.md`: where each
  kind of code is, and what it may import. The check fails when they differ. A product on Biome gets the whole map and `effect.json`.
- A file that fits no line is refused. Put it where its kind already is. Only a new part of the product gets a new line.
- `wrongImports` lists imports that are wrong today, as `"src/a.ts -> src/b.ts"`.
- `places` names a checker of the product itself, if it is stricter and `check` runs it. Agent Office has one.
- `ownEdge` names the one edge file with `effect/http`, for a product that may not use `@agent-kit/product`.

**Moved for good.** `old` lists folders and files that have not moved to Effect. The rules about Effect do not hold there, those about
imports do. New code does not call old services. Once `main` has a map, it stays. `old` and `wrongImports` only get shorter, and a line
cannot change to a kind with fewer rules. When `old` is empty, zod, hono and the
MCP library have to be gone from the dependencies. Only `views` may keep hono, to draw pages.

**Without Effect on purpose.** `plain` lists code that cannot use Effect, with the reason, and `AGENTS.md` shows both:
`"plain": { "src/hook.ts": "starts at every prompt, and Effect takes too long to load" }`. There are only three good reasons: it runs in a
process that must not load Effect, it runs on a page without Effect, or it is a published function that gives a promise.

- Only `client`, `start` and `rules` can be there, as a line of the map or a part of one. A file or folder below it with a line of its own and
  another kind keeps its rules.
- A `client` or `start` file there may not load Effect, also not through another file. Types and `await import()` of a file of ours are fine.
  So for a process that must not load Effect, put its start file into `plain`. Then the check follows everything that it loads.
- In `client` and `start` the rules about Effect do not hold. A rule may have `async`, promises, `JSON.parse` and error classes of its own,
  and nothing else changes for it: `Schema` and `Result`, but no `Effect`, fetch, clock, random value, environment or timer, and imports only from `rules` and `data`.
- Services and start files may import such a rule. Around its promise they write `Effect.tryPromise` with an error of their own.
- Once `main` has a map, `plain` only takes what was in `old`.

## The catalogue

`catalogue.json` lists everything that others can call, by kind:

```json
{
  "tools": ["edit_base", "read_base"],
  "endpoints": ["POST /v1/bases/:base/edits"],
  "functions": ["agent-tables-sdk createTables"],
  "commands": ["agent-tables backup"],
  "panels": ["read_base"]
}
```

A product on Biome names the tests behind each entry.

- **Complete.** A test takes the names from the code itself, such as the answer of `tools/list`, the routes of the app and the
  exports of the package, and compares them with the file. Something new fails until it is listed, and something that
  disappears fails until somebody takes it out on purpose.
- **Proven.** A test calls each entry the way its users do, and checks what they get. To find out if there is one, break the
  entry: a test has to fail. One loop over all entries is fine if it really runs each.
- **Exhaustive where it can be.** Rules with few cases, such as role by action or the states of a job, are checked in every
  combination. Rules with endless input, such as merging edits or parsing, are checked with random input (`fast-check`)
  against a statement that must always hold: a repeat changes nothing, undo gives back what was there.

A product with nothing to list says why in `standard.json`: `"catalogue": "Only documents."`.

## Fast checks

A pull request runs what finds most mistakes in less than 5 minutes: `check`, with browser tests and containers in jobs
side by side. What takes longer runs in `nightly.yml` at night and on demand: other databases, real renders, whole
products together, large random runs. To make a job fast, first look at where its time goes: `gh run view <id> --json jobs`.

- Cache the package store and downloaded browsers. Install only what the job uses.
- Run test files side by side, or split them over jobs with a matrix. Start servers and browsers once for each file.
- Wait for something to happen, never for a time. Use a clock that the test moves.
- Build once. Do not repeat in one job what another already checks.

## Merging

`main` accepts only pull requests whose `gate` passed. That job waits for all others that the change needs. The rule applies to administrators too. Without it every other rule here is advice.

## What stops an agent that is stuck

An agent that cannot meet a rule could change the rule. Three things stop that:

- **The guard.** `.github/workflows/guard.yml` calls `judge.yml` at `main`. That runs the standard of `main` over Kit and every product
  of the pull request. So a new rule comes in one pull request, with all that changes because of it. `check` holds the
  change to the new rules, and the guard to those of `main`.
- **Only stricter.** Limits in `maxLines` can only fall, `skip` cannot grow, the catalogue cannot be switched off, and there are no
  new exceptions. If a rule is wrong, change it here, for every product.
- **Planted mistakes.** Settings can look right and do nothing. So when scripts, lint or compiler settings change, the standard
  writes an `any`, a lost promise and a wrong type into each part of the code. `lint` and `typecheck` have to name each of them.
  With Effect it adds one mistake of each kind, such as an effect that never runs, in every part that has moved.
  Run it yourself with `node scripts/standard.mjs --prove`.

`tests/standard.test.ts`, `tests/new-tools.test.ts`, `tests/effect-standard.test.ts` and `tests/effect-patterns.test.ts` try each known way around. This is made for an agent that is stuck and
takes a shortcut, not for somebody who attacks. What stays open: whoever has the rights of an administrator on GitHub can
switch the protection of `main` off, and a test can still check too little. For the second, break the code on purpose.

## Benchmarks

Tests say whether a product is correct. A benchmark says how well it works for the people who use it, so that an agent can decide
what to improve. `pnpm bench` runs it, with `scripts/bench.mjs`.

- `evals/` has the benchmark. `evals/baselines/` keeps results, with the data's source, version and licence, and no content.
- The data is public, made by us, or used to compare with other software. All three have the same result format.
- `pnpm bench --against main` measures both versions on the same computer and says BETTER, WORSE or `no difference shown`.
- `check` only looks whether the kept results are complete. **A score never fails a change**: agents would tune for the score.
- `check` and pull requests never call a paid model.
