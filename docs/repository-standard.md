# Repository standard

Agents write and maintain every Agent Kit repository, and nobody reads each change. Assume that the next agent sees only the files it opened, copies the nearest example and takes the shortest path that compiles. A change that looks right from one file must be right for the whole repository.

`standard/standard.mjs` checks what can be checked. Every repository has an unchanged copy at `scripts/standard.mjs`, and `check` runs it first.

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
| One `check` command, which CI also runs | Done means the same everywhere |
| Pinned package manager, committed lockfile | Every agent gets the same tools |
| The Node, TypeScript and Bun versions named in `standard.mjs`, and no corepack, which Node 26 does not have | One toolchain. An upgrade changes one file and is copied |
| Plain version numbers such as `0.3.0`, and no prereleases | Every release is newer than the last, and installs without a flag |
| Eight strict compiler settings | They catch what agents get wrong most |
| Lint errors for floating and misused promises, import cycles and `any` | They compile and fail later |
| A reason behind every silenced rule, and no skipped test | Silence hides the next mistake |
| At most 500 lines in a file. A longer one may only shrink | An agent reads all of it |

`standard.json` holds what a repository cannot meet yet: `maxLines` for long files, and `exceptions` with a rule, a reason and an `until` date. The check fails when an exception ends.

## Merging

`main` accepts only pull requests whose `check` passed. The rule applies to administrators too. Without it every other rule here is advice.
