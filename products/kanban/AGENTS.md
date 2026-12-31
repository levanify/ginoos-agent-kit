# Working on Agent Kanban

```sh
npm install --global pnpm@10.11.1   # with the Node version in .node-version
pnpm install
pnpm dev            # http://localhost:4610 with demo data
pnpm check          # the standard, lint, types and tests: run this before you finish. CI runs the same
pnpm test:browser   # after a change to web/. Set CHROMIUM to your browser, or run `pnpm exec playwright install chromium`
pnpm format         # fixes the format
```

One test file: `pnpm build && node --test test/core.test.ts`. The tests run what is in `dist/`, so build first.

The tests use Postgres in memory. After a change to `src/index.ts` or `src/schema.ts` run them on a server too, as CI does. Only
there do requests really run at the same moment: `RUNS=15 TEST_DATABASE_URL=postgres://postgres:test@localhost:5432/postgres pnpm test`.

After a change to the engine: `RUNS=3000 node --test test/properties.test.ts`, as CI does each night. A failure prints
the shortest story that breaks a rule.

## Where things go

| To change | Start in |
| --- | --- |
| What a task, project or edit is | `src/model.ts`, then `apply` in `src/engine.ts` |
| A rule for all tasks, a filter or a number in Insights | `validate`, `select` or `report` in `src/engine.ts` |
| Who is told of a change | `told` in `src/engine.ts`, and `concerned` next to it, which must name them before the change |
| What is stored | A step at the end of `MIGRATIONS` in `src/schema.ts`. The queries are in `src/index.ts` |
| Something an agent can do | `tools` in `src/tools.ts`. MCP, HTTP and the page are made from it. Then an example in `test/tools.test.ts`, a row in `docs/api.md` and its tests in `catalogue.json` |
| What Agent Access is told of a call | `call` in `src/tools.ts`, through which every call passes |
| Who may come in, and what the directory is asked | `src/visit.ts` |
| An address, header or cookie | `src/http.ts` |
| What the page shows | `web/views.ts`. A dialog with fields is in `web/forms.ts` |
| How a form saves while others work, and what happens when two people change the same field | `web/editing.ts` |
| What a dialog does while an answer is slow, or after the session has ended | `web/dialog.ts`. After an `await`, use the form that `save` was given, never what is open now |
| What happens when the answer to a save is lost | `web/sender.ts` |
| What a button does | Its name in `web/actions.ts`, its handler in `web/app.ts`, a try in `test/browser/page.browser.ts` |
| The view inside a chat | `web/panel.html`. It has no build step and no imports |
| A release | The version in `package.json`, and what changed for users in `CHANGELOG.md` |

## Rules

| Rule | Enforced by |
| --- | --- |
| Only `src/index.ts` opens the database, with `@agent-kit/database` | Lint: `noRestrictedImports` |
| A query for a visitor goes through `own`, so that the rules on rows hold. A new table has `org` and such a rule | `test/rows.test.ts` |
| A step in `MIGRATIONS` that was released never changes | `test/stored.test.ts` |
| What is written because of what was read holds a lock from before the read | `test/together.test.ts` |
| Only `web/html.ts` writes markup, so the text of people is escaped | Lint: `lint/markup.grit`; the type `Html` |
| `engine.ts` and `model.ts` also run in the browser: nothing of Node in them | `pnpm build` |
| What is bundled is not needed at run time: of `@agent-access/client` only `src/server.ts` and `src/http.ts` run code, of `@agent-kit/database` only `src/index.ts` and `src/schema.ts`, others import types, and nothing in `src/` runs code of `@agent-kit/product` | `test/package.test.ts` |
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

- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change
  the check. `scripts/standard.mjs` and `guard.yml` are copies from agent-kit: change them there, for everyone.
- A change goes through `commit`: one transaction, all or nothing, with history and notices. Never wait for Agent Access in it. Do not add a second way to write a project.
- An agent acts as its person, never with more rights, and its changes carry its name.
- Refuse with `requireThat` and a message that says what to do. Any other exception is a bug, and its text is not shown.
- `src/index.ts` is a public SDK. Its exports and `Session` can grow, but not change.
- A bug fix starts with a test that fails without it. Commits read `type(scope): subject`.
