# Working on Agent Kanban

[The guide at the top](../../AGENTS.md) holds here too: installing, checks, commits, releases, and when to stop and ask.

```sh
pnpm dev            # http://localhost:4610 with demo data
pnpm check          # the standard, lint, types and tests
pnpm test:browser   # after a change to web/. Set CHROMIUM to your browser, or run `pnpm exec playwright install chromium`
pnpm format         # fixes the format
```

One test file: `pnpm unit test/core.test.ts`. The tests run the source. Those of the page and of the command use `dist/`, so
build once before.

The tests use Postgres in memory. After a change to `src/index.ts` or `src/schema.ts` run them on a server too, as CI does. Only
there do requests really run at the same moment: `RUNS=0.3 TEST_DATABASE_URL=postgres://postgres:test@localhost:5432/postgres pnpm test`.

What goes wrong with every server one day, such as a crash after each save, is tried with each tool by `pnpm test:failures`. It
needs a real Postgres in `TEST_DATABASE_URL`. A new tool needs an example in `test/failures/failures.test.ts`.

After a change to the engine: `pnpm test:nightly`, as CI does each night. A failure prints
the shortest story that breaks a rule.

## Where things go

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Kind | Where | What it is | May import |
| --- | --- | --- | --- |
| data | `src/model.ts`, `src/calls.ts`, `src/refusals.ts`, `src/visitor.ts` and 3 more | schemas, IDs and errors | data |
| rules | `src/engine.ts`, `src/select.ts`, `web/drafts.ts`, `web/update.ts` | product logic and calculations, as plain functions | rules, data |
| settings | `src/settings.ts` | what the program is told from outside, read once with Config | settings, data |
| services | `src/boards.ts`, `src/visit.ts` | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | `src/tools.ts` | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | `src/edge.ts` | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| pages | `web/` | what runs in a browser | pages, client, rules, data |
| start, runtime | `src/http.ts`, `src/server.ts`, `src/promises.ts` | starts the program and puts all services together | everything |

What each file holds stands in `map` of `standard.json`.

<!-- /map -->

## Where a change starts

| To change | Start in |
| --- | --- |
| What a task, project or edit is | `src/model.ts`, then `apply` in `src/engine.ts` |
| A rule for all tasks | `validate` in `src/engine.ts` |
| A filter or a number in Insights | `select` or `report` in `src/select.ts` |
| Who is told of a change | `told` in `src/engine.ts`, and `concerned` next to it, which must name them before the change |
| What is stored | A step at the end of `MIGRATIONS` in `src/schema.ts`. The queries are in `src/boards.ts` |
| Something an agent can do | Its input and answer in `src/calls.ts`, then `tools` in `src/tools.ts`. MCP, HTTP and the page are made from it. Then an example in `test/tools.test.ts`, a row in `docs/api.md` and its tests in `catalogue.json` |
| What Agent Access is told of a call | `log` of the tool in `src/tools.ts`. The shared edge tells it for every call |
| What the directory is asked | `src/visit.ts` |
| An address, header or cookie, and who may come in | `src/edge.ts` |
| What the page shows | `web/views.ts`. A dialog with fields is in `web/forms.ts` |
| What a click, an answer or the end of the session leads to: saving while others work, two people in one field, an answer that is slow or lost | A message in `web/model.ts`, then `update` in `web/update.ts`, with a test in `test/page.test.ts` |
| Which edits come from a form | `web/drafts.ts` |
| What the page asks the server and the browser for | A command in `web/model.ts`, done in `web/perform.ts` |
| What a button does | Its name in `web/actions.ts`, its handler in `web/app.ts`, a try in `test/browser/page.test.ts` |
| The view inside a chat | `web/panel.html`. It has no build step and no imports |
| A release | The version in `package.json`, and what changed for users in `CHANGELOG.md`. The tag `kanban-v0.5.1` releases it |

## Rules

| Rule | Enforced by |
| --- | --- |
| Only `src/boards.ts` works with the database, with `@agent-kit/database` | Lint: `noRestrictedImports` |
| A query for a visitor goes through `own`, so that the rules on rows hold. A new table has `org` and such a rule | `test/rows.test.ts` |
| A step in `MIGRATIONS` that was released never changes | `test/stored.test.ts` |
| What is written because of what was read holds a lock from before the read | `test/together.test.ts` |
| Only `web/html.ts` writes markup, so the text of people is escaped | Lint: `lint/plugin.ts`; the type `Html` |
| `select.ts` also runs in the browser: nothing of Node in it, and only types from `model.ts`, which would bring Effect along | `pnpm build` |
| The package installs with npm, also as a program, and its types have no error for a user without `skipLibCheck` | `scripts/pack.sh`, on GitHub and for a release |
| The shared packages are not published. `build.mjs` puts their code and their types into `dist/` | `test/package.test.ts` |
| Only `web/update.ts` changes what the page knows. It calculates, and leaves the rest to `web/perform.ts` | Its kind in the map: rules import nothing else |
| Another spelling of an address, such as `/MCP`, is not that address | `test/http.test.ts` |
| Every tool says if it reads or writes, and who may only read cannot write | The type `Contract`; `test/tools.test.ts` |
| Released tools keep their names, inputs and contracts | `test/released/contract.json`. If a change is meant, raise its `actionVersion` and run `UPDATE_CONTRACT=1 pnpm test` |
| Every tool, address, export, edit, filter, command, panel and button is in `catalogue.json` with its tests | `test/catalogue.test.ts`, and the standard looks for the titles |
| Every tool gives the same over MCP and HTTP, is refused to whoever may not use it, and can be sent twice | The table in `test/tools.test.ts`, which does not compile without a new tool |
| Every edit says who may do it, what it changes and whom it tells; every filter what it finds | The tables in `test/edits.test.ts` |
| Any changes by anybody leave each project sound, and a refused one leaves nothing | `test/properties.test.ts` |
| Agent Access hears once of each call by an agent, with IDs and never with words | `test/tools.test.ts` |
| The SQLite file of an older release still moves. Never edit a file in `test/released` by hand | `test/stored.test.ts` |
| Every action asks the directory now whether its visitor is a member. No answer is kept | `test/directory.test.ts` |
| No request reads the whole directory, except a search for people | `test/directory.test.ts` counts the questions |
| Every button has a handler and is tried in a browser | The type `Action` |

These need judgment:

- A change goes through `commit`: one transaction, all or nothing, with history and notices. Never wait for Agent Access in it. Do not add a second way to write a project.
- An agent acts as its person, never with more rights, and its changes carry its name.
- Refuse with a class of `src/refusals.ts` and a message that says what to do. Anything else that fails is a bug, and its text is not shown.
- `src/index.ts` is a public SDK with promises. Its exports and `Session` can grow, but not change. `src/effect.ts` is the same for programs with Effect.
