# Repository standard

Agents write and maintain every Agent Kit repository, and nobody reads each change. Assume that the next agent sees only the files it opened, copies the nearest example and takes the shortest path that compiles. A change that looks right from one file must be right for the whole repository.

`standard/standard.mjs` checks what can be checked. Its copy at `scripts/standard.mjs` is the one that judges, and `check` runs it first. Kit at the top and each folder in `products/` are judged alone, each with its own `standard.json`. What the whole repository has once is at the top: the lockfile, the version of Node, the workflows and the standard.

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
| The Node, TypeScript and Bun versions named in `standard.mjs`, and no corepack, which Node 26 does not have | One toolchain. An upgrade changes one file and is copied |
| Jobs on a pull request end within 10 minutes, and older runs are cancelled. Aim for less than 5 | An agent waits for them |
| `catalogue.json` | Nothing that others use can break or disappear unnoticed |
| Plain version numbers such as `0.3.0`, and no prereleases | Every release is newer than the last, and installs without a flag |
| Eight strict compiler settings | They catch what agents get wrong most |
| Tests take the browser from `CHROMIUM` | One setting works in every repository |
| Lint errors for floating and misused promises, import cycles and `any` | They compile and fail later |
| A reason behind every silenced rule, and no skipped test | Silence hides the next mistake |
| At most 500 lines in a file. A longer one may only shrink | An agent reads all of it |
| With Effect: a map of the folders, and imports only between kinds that may use each other | A new file has one right place, and the logic cannot leak into the edge or a page |
| With Effect: one exact version, `effect-tsgo` as the type check, and `effect.json` as its settings | The compiler sees an effect that never runs and an error that nobody handles |
| With Effect: no pattern that hides an error or goes around a service, see [Effect in Agent Kit](effect.md) | They compile, and fail later |

`standard.json` holds what a repository cannot meet yet: `maxLines` for long files, and `exceptions` with a rule, a reason and an `until` date. The check fails when an exception ends.

A repository without Effect needs no map, and the rules for Effect do not look at it.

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

- `node scripts/standard.mjs --write` writes the map into `AGENTS.md` and makes `effect.json` from it. The check fails when they differ.
- A file that fits no line is refused. Put it where its kind already is. Only a new part of the product gets a new line.
- `wrongImports` lists imports that are wrong today, as `"src/a.ts -> src/b.ts"`.
- `places` names a checker of the repository itself, if it is stricter and `check` runs it. Agent Office has one.
- `ownEdge` names the one edge file with `effect/http`, for a repository that may not use `@agent-kit/product`.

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

`catalogue.json` lists everything that others can call, by kind, with the tests that fail when it breaks:

```json
{
  "tools": { "edit_base": ["tests/tools.test.ts: an edit is saved once"] },
  "endpoints": { "POST /v1/bases/:base/edits": ["tests/http.test.ts: HTTP and MCP save the same"] },
  "functions": { "agent-tables-sdk createTables": ["tests/embed.test.ts: an app can have it inside"] },
  "commands": { "agent-tables backup": ["tests/backup.test.ts: a backup opens"] },
  "panels": { "read_base": ["tests/panel.test.ts: a cell can be changed"] }
}
```

- **Complete.** A test takes the names from the code itself, such as the answer of `tools/list`, the routes of the app and the
  exports of the package, and compares them with the file. Something new fails until it is listed.
- **Proven.** A named test calls the entry the way its users do, and checks what they get. To find out if it is one, break the
  entry: the test has to fail. A list that is checked by one loop over all entries is fine if the loop really runs each.
- **Exhaustive where it can be.** Rules with few cases, such as role by action or the states of a job, are checked in every
  combination. Rules with endless input, such as merging edits or parsing, are checked with random input (`fast-check`)
  against a statement that must always hold: a repeat changes nothing, undo gives back what was there.

A repository with nothing to list says why in `standard.json`: `"catalogue": "Only documents."`.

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
  of the pull request. A new rule comes in two pull requests: first the original in `standard/`, then its copy in `scripts/`, with
  every `effect.json` that changes because of it.
- **Only stricter.** Limits in `maxLines` can only fall, `skip` cannot grow, the catalogue cannot be switched off, and there are no
  new exceptions. If a rule is wrong, change it here, for every repository.
- **Planted mistakes.** Settings can look right and do nothing. So when scripts, lint or compiler settings change, the standard
  writes an `any`, a lost promise and a wrong type into each part of the code. `lint` and `typecheck` have to name each of them.
  With Effect it adds one mistake of each kind, such as an effect that never runs, in every part that has moved.
  Run it yourself with `node scripts/standard.mjs --prove`.

`tests/standard.test.ts`, `tests/effect-standard.test.ts` and `tests/effect-patterns.test.ts` try each known way around. This is made for an agent that is stuck and
takes a shortcut, not for somebody who attacks. What stays open: whoever has the rights of an administrator on GitHub can
switch the protection of `main` off, and a test can still check too little. For the second, break the code on purpose.

## Benchmarks

Tests say whether a product is correct. A benchmark says how well it works for the people who use it, so that an agent can decide
what to improve. `pnpm bench` runs it, and `scripts/bench.mjs` is the same file in every repository.

- `evals/` has the benchmark. `evals/baselines/` keeps results, with the data's source, version and licence, and no content.
- The data is public, made by us, or used to compare with other software. All three have the same result format.
- `pnpm bench --against main` measures both versions on the same computer and says BETTER, WORSE or `no difference shown`.
- `check` only looks whether the kept results are complete. **A score never fails a change**: agents would tune for the score.
- `check` and pull requests never call a paid model.
