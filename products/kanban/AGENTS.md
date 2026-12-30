# Working on Agent Kanban

```sh
npm install --global pnpm@10.11.1   # with the Node version in .node-version
pnpm install
pnpm dev            # http://localhost:4600 with demo data
pnpm check          # the standard, lint, types and tests: run this before you finish
pnpm test:browser   # after a change to web/. Set CHROMIUM to your browser, or run `pnpm exec playwright install chromium`
pnpm format         # fixes the format
```

One test file: `pnpm build && node --test test/core.test.ts`. The tests run what is in `dist/`, so build first.

## Where things go

| To change | Start in |
| --- | --- |
| What a task, project or edit is | `src/model.ts`, then `apply` in `src/engine.ts` |
| A rule for all tasks, a filter or a number in Insights | `validate`, `select` or `report` in `src/engine.ts` |
| Who is told of a change | `told` in `src/engine.ts`, and `concerned` next to it, which must name them before the change |
| What is stored | `src/index.ts`, the only file with SQL |
| Something an agent can do | `actions` in `src/tools.ts`. MCP, HTTP and the page are made from it. Then a row in `docs/api.md` |
| Who may come in, and what the directory is asked | `src/visit.ts` |
| An address, header or cookie | `src/http.ts` |
| What the page shows | `web/views.ts`. A dialog with fields is in `web/forms.ts` |
| What a button does | Its name in `web/actions.ts`, its handler in `web/app.ts` |
| The view inside a chat | `web/panel.html`. It has no build step and no imports |

## Rules

| Rule | Enforced by |
| --- | --- |
| Only `src/index.ts` opens the database | Lint: `noRestrictedImports` |
| Only `web/html.ts` writes markup, so the text of people is escaped | Lint: `lint/markup.grit`; the type `Html` |
| `engine.ts` and `model.ts` also run in the browser: nothing of Node in them | `pnpm build` |
| Only `src/server.ts` runs code of `@agent-access/client`. Others import its types | `test/package.test.ts` |
| Every tool says if it reads or writes, and who may only read cannot write | The type `Contract`; `test/contract.test.ts` |
| Released tools keep their names, inputs and contracts | `test/released/tools.json`. If a change is meant: `UPDATE_TOOLS=1 pnpm test`, and say so in the commit |
| A database of an older release keeps working. Never edit a file in `test/released` by hand | `test/stored.test.ts` |
| Every action asks the directory now whether its visitor is a member. No answer is kept | `test/directory.test.ts` |
| No request reads the whole directory, except a search for people | `test/directory.test.ts` counts the questions |
| Every button has a handler | The type `Action` |

These need judgment:

- A change goes through `commit`: one transaction, all or nothing, with history and notices. Do not add a second way to write a project.
- An agent acts as its person, never with more rights, and its changes carry its name.
- Refuse with `requireThat` and a message that says what to do. Any other exception is a bug, and its text is not shown.
- `src/index.ts` is a public SDK. Its exports and `Session` can grow, but not change.
- A bug fix starts with a test that fails without it. Commits read `type(scope): subject`.
