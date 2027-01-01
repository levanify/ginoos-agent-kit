# Working on Agent Memory

```sh
pnpm install
pnpm run check        # standard, linter, types and the tests: run this before you finish. CI runs the same
pnpm test:browser     # the dashboard and the panel in a browser
pnpm vitest run tests/http.test.ts   # one file
UPDATE_CONTRACT=1 pnpm vitest run tests/mcp.test.ts   # after a tool changed and its `actionVersion` rose
pnpm bench --against memory-v0.8.0   # is all the evidence in what one recall returns? No model. `--save` keeps the result
RUNS=30 pnpm vitest run tests/random.test.ts   # more random cases, as CI does at night
```

You need the Node version in `../../.node-version`, and Chrome for `tests/panel.test.ts` and `tests/dashboard.test.ts`, or another browser named in `CHROMIUM`. Tests
use an embedded Postgres. `TEST_DATABASE_URL=postgres://...` runs them on a server, with a login that only owns its database and
behind a pooler in transaction mode (`tests/pooler.ts`), as the hosted service does. No test calls a real model.

[docs/architecture.md](docs/architecture.md) explains why things are as they are. Staying small is a goal: no new dependency, layer
or option without a present need.

## Where things go

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Kind | Where | What it is | May import |
| --- | --- | --- | --- |
| data | `src/types.ts`, `src/errors.ts`, `src/version.ts`, `src/core/schema.ts` and 1 more | schemas, IDs and errors | data |
| rules | `src/turns.ts`, `src/input.ts`, `src/core/records.ts`, `src/core/access.ts` and 2 more | product logic and calculations, as plain functions | rules, data |
| settings | `src/settings.ts` | what the program is told from outside, read once with Config | settings, data |
| services | `src/core/lock-file.ts`, `src/core/`, `src/server/callers.ts`, `src/server/doing.ts` and 1 more | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | `src/server/api.ts`, `src/server/tools.ts` | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | `src/server/` | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| client | `src/client/`, `src/adapters/`, `src/importers/`, `src/cli/` | what other programs import to call the product | client, rules, data |
| pages | `web/` | what runs in a browser | pages, client, rules, data |
| start, runtime | `src/core/cross-encoder-process.ts`, `src/server/main.ts`, `src/runtime.ts`, `src/adapters/hook.ts` and 3 more | starts the program and puts all services together | everything |

What each file holds stands in `map` of `standard.json`.

<!-- /map -->

| To change | Start in |
| --- | --- |
| What can be sent, and its limits | `src/types.ts`, which the server, the client library and the engine share |
| Who may read or change what in a memory | `src/core/engine.ts` and `src/core/access.ts` |
| Whose memory somebody gets | `mayOpen()` in `src/core/whose.ts`; `src/server/callers.ts` asks it |
| How something is found and ranked | `src/core/search.ts`, with `pnpm bench` and numbers from [evals](evals/README.md) before and after |
| How turns become facts | `src/core/distill.ts` |
| What was erased or forgotten, and what muting undoes | `src/core/gone.ts` and `src/core/muting.ts` |
| A table, column or index | a new entry at the end of `MIGRATIONS` in `src/core/schema.ts` |
| What an agent reads of a tool | `src/server/tools.ts` |
| What Agent Access is told of what agents do | `src/server/doing.ts` |
| The panel beside a chat | `web/panel.ts` |
| What the dashboard does | `update()` in `web/js/update.ts`, from the model and the messages in `model.ts` |
| How the dashboard looks | `web/js/pages/`, which give back markup from `h()`. `node web/dev/mock-server.mjs` shows it with sample data |
| An address of the API | `src/server/api.ts`, `MemoryClient` in `src/client/index.ts`, `docs/http-api.md` |
| A setting | `src/settings.ts`, `docs/self-hosting.md`, and `SETTINGS` in `src/cli/local.ts` unless it is a secret or only for servers, or a restart loses it |
| A platform with hooks | `src/adapters/hosts/<id>.ts`, then `HOST_IDS` in `hosts/types.ts` and `hosts/index.ts`. The compiler and tests name the rest. Add it to the table in the README too, link the vendor's documentation, and say what you have seen running |
| Reading another program's history | `src/importers/<name>.ts` and `index.ts`, the most specific one first. Count what you leave out with `skip()` |
| What goes to the log or to a person when something breaks | `src/core/problem.ts` |

## Rules

| Rule | Enforced by |
| --- | --- |
| `types.ts` imports nothing of ours, `core` knows no HTTP, hooks and importers never load the engine | lint |
| Every method of the client library and every address has an example. It runs for the person, for agents with each right, for strangers, and twice | types, `tests/actions.test.ts` |
| Everything that others use is in `catalogue.json` with a test that fails when it breaks | `tests/catalogue.test.ts`, `../../scripts/standard.mjs` |
| Nothing of a memory gets into the log, an error or a report | `tests/private.test.ts`, `tests/mcp.test.ts`, `tests/architecture.test.ts` |
| What an agent does is reported once, by every door, also when it was refused or failed, and never on which record | `tests/mcp.test.ts`, `tests/architecture.test.ts` |
| A released tool stays as it is, or raises its `actionVersion` | `tests/mcp.test.ts` |
| A released migration never changes. Add its hash to the test when it is released | `tests/database.test.ts` |
| Each table has few places that write to it, and few places use the connection that sees everybody | `tests/architecture.test.ts` |
| Row-level security guards every table that a request can reach | `tests/database.test.ts` |
| A new way of reading respects spaces and muting, and is noted for the erasure receipt | `READS` in `tests/promises.test.ts` |
| What was erased, forgotten or muted stays away, nothing else goes with it, and a turn that is reported again is kept once | `tests/random.test.ts`, `tests/gone.test.ts`, `tests/isolation.test.ts` |
| A hook prints nothing, never fails and ends in time | `tests/adapters/hook.test.ts` |
| Disconnecting gives back every settings file as it was | `tests/random.test.ts`, `tests/adapters/connect.test.ts` |
| Every setting is documented | `tests/settings.test.ts` |
| The README installs the package of this version, at the address of its own release | `tests/catalogue.test.ts` |
| No lost promises, import cycles or `any`, and at most 2000 lines in a file | lint, `../../scripts/standard.mjs` |

These need judgment:

- In the code that stays without Effect, look at what a file or an answer holds as `unknown`, never with a cast.
- Trust comes from the channel, never from what a text says.
- Work in the background acts for somebody only after asking again who they are. `distil()` in `src/core/distill.ts` shows how.
- The row in `distilling` is the stored job of a person: lease, tries and last error. Do not add the job queue of the database package:
  it keeps the ID of a person for 30 days after their memory was erased.
- An error made of somebody else's words is a `Problem`: our words for the log, theirs for the person only.
- Name a test in the catalogue only if it fails when the entry breaks. Break it once to find out.
- `connect`, `start`, `import` and `evals/answers.ts` change the home folder. Set `HOME` and `AGENT_MEMORY_HOME` to a temporary
  one while you try them. Evals that cost money are never part of `check`.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the
  check.
- A bug fix starts with a test that fails without it. Commits read `type(scope): subject`.
- Releases are plain numbers. Raise the version in `package.json`, `src/version.ts` and both `plugins/agent-memory/.*-plugin/plugin.json`,
  the address of the package in `README.md`, write what changed for users in `CHANGELOG.md`, and merge. Publishing a GitHub
  release with the tag `memory-v<version>` releases Memory alone and attaches its package.
- `../../scripts/standard.mjs` judges every product.
