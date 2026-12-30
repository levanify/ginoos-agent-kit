# Repository standard

Agents write and maintain every Agent Kit repository, and nobody reads each change. Assume that the next agent sees only the files it opened, copies the nearest example and takes the shortest path that compiles. A change that looks right from one file must be right for the whole repository.

`standard/standard.mjs` checks what can be checked. Every repository has an unchanged copy at `scripts/standard.mjs`, and `check` runs it first. After a change, `pnpm fleet --write` copies it to the checkouts next to this one. CI compares all copies every night.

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
| The Node, TypeScript and Bun versions named in `standard.mjs`, and no corepack, which Node 26 does not have | One toolchain. An upgrade changes one file and is copied |
| Jobs on a pull request end within 10 minutes, and older runs are cancelled. Aim for less than 5 | An agent waits for them |
| `catalogue.json` | Nothing that others use can break or disappear unnoticed |
| Plain version numbers such as `0.3.0`, and no prereleases | Every release is newer than the last, and installs without a flag |
| Eight strict compiler settings | They catch what agents get wrong most |
| Tests take the browser from `CHROMIUM` | One setting works in every repository |
| Lint errors for floating and misused promises, import cycles and `any` | They compile and fail later |
| A reason behind every silenced rule, and no skipped test | Silence hides the next mistake |
| At most 500 lines in a file. A longer one may only shrink | An agent reads all of it |

`standard.json` holds what a repository cannot meet yet: `maxLines` for long files, and `exceptions` with a rule, a reason and an `until` date. The check fails when an exception ends.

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

`main` accepts only pull requests whose `check` passed. The rule applies to administrators too. Without it every other rule here is advice.

## What stops an agent that is stuck

An agent that cannot meet a rule could change the rule. So what loosens one is compared with `main`:

- A limit in `maxLines` can only fall. A new file never gets one.
- `skip` can not grow, and the catalogue can not be switched off.
- An exception ends within 90 days, and can not be extended.
- A lint rule has to be an error, also where `overrides` change it. Only tests may use `any`.
- A test in the catalogue has to exist outside comments, and may not return at once.

`tests/standard.test.ts` tries each way around. One way stays open: a pull request can change `scripts/standard.mjs` or the
workflow itself. The check called `fleet` compares every repository with this one each night and fails when a copy differs.
