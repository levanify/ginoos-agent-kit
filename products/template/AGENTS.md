# Working on Notes

```sh
pnpm install
pnpm check          # standard, lint, types and tests: run this before you finish. CI runs the same
pnpm fix            # formats and sorts imports
pnpm test:browser   # after a change in public/. Set CHROMIUM to your browser, or run `pnpm exec playwright install chromium`
pnpm try            # your change at work, without secrets: calls, pictures, or a server. scripts/try.ts has examples
pnpm bench          # does search find the right note? Compares with evals/baselines, and --against main
pnpm test:update    # records new tools and database steps in tests/released
pnpm test:kit       # with the real Agent Access and Kit, if agent-access-sdk and agent-kit are next to this folder
node --test tests/store.test.ts   # one file
```

You need the Node version in `.node-version`. There is no build: Node and the browser get the files as they are.
<!-- <only-template> -->

New products start from this folder, so every line here is copied into all of them. Add only what every product needs, and
write "note" only for the item, because `pnpm new` renames that word everywhere. Run `pnpm test:new` after every change.
<!-- </only-template> -->

## Where things go

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Path | Kind | Holds |
| --- | --- | --- |
| `src/product.ts` | data | the name, the title and the port |
| `src/model.ts` | data | what a note can hold, its limits, and how it is refused |
| `src/actor.ts` | data | who asks, and in which organization |
| `src/schema.ts` | data | the steps of the database. A table, column or index is a new step at the end |
| `src/rules.ts` | rules | calculations about a note |
| `src/settings.ts` | settings | everything that the server is told from outside |
| `src/database.ts` | services | what a query must name |
| `src/store.ts` | services | what is saved, and who may do it |
| `src/actions.ts` | actions | something that people or agents can do. MCP, HTTP and OpenAPI are made from it |
| `src/sharing.ts` | actions | what only a person can do, on the page |
| `src/mcp.ts` | edge | what Kit and chat apps see: the instructions, the panel and the reports |
| `src/server.ts` | edge | signing in, addresses and the page |
| `src/live.ts` | start | which services belong together |
| `src/main.ts` | start | the start of the server |
| `public/` | pages | the page: decisions in `state.ts`, drawing in `page.ts`. The panel beside a chat: `panel.js` |
| `scripts/` | script | commands for who works on this |

| Kind | What it is | May import |
| --- | --- | --- |
| data | schemas, IDs and errors | data |
| rules | product logic and calculations, as plain functions | rules, data |
| settings | what the program is told from outside, read once with Config | settings, data |
| services | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| start | starts the program and puts all services together | everything |
| pages | what runs in a browser | pages, client, rules, data |
| script | tools for the people and agents who work here | everything |

<!-- /map -->

A page of Effect patterns with examples is in
[docs/effect.md](../../docs/effect.md), and what the shared packages offer is in
`node_modules/@agent-kit/product/README.md`. For Effect itself read `node_modules/effect/AGENTS.md`: it is version 4, and
what you remember is probably version 3. What is measured is in `evals/search.ts`: then `pnpm bench --save`.

## A new action

1. Add an entry to `src/actions.ts`. Copy `edit_note` for a change of something that is there, `add_to_note` for something new,
   and `read_note` for a read.
2. `errors` names every refusal that `run` can end with. The compiler refuses others. Of the database none need a mention.
3. If it needs a new query, add a method to `src/store.ts` with `reads(role, …)` or `changes(role, …)`. A calculation goes
   into `src/rules.ts`, as a plain function.
4. The compiler now asks for an example in `tests/actions.test.ts` and a role in `tests/store.test.ts`. The example runs over
   MCP, HTTP and the page, as every role, twice, and against an old revision.
5. Add the tool and its two addresses to `catalogue.json`, and a line to the table in `README.md`.
6. Run `pnpm test:update` and commit what it wrote.

## Rules

| Rule | Enforced by |
| --- | --- |
| Every action has a scope and an example that runs. Every store method has a least role | types, `tests/actions.test.ts`, `tests/store.test.ts` |
| A query names its organization, and one about a note also the note | the types in `src/database.ts` |
| Each file has one kind, and imports only what the table above allows | `../../scripts/standard.mjs` |
| Only `src/store.ts` reads and writes rows | lint, `../../scripts/standard.mjs` |
| Nothing is thrown. What somebody can act on is a `refusal` with a type, and a bug is a defect | `../../scripts/standard.mjs`, `pnpm typecheck` |
| Two changes of one note happen one after the other, on all servers | `lock` in `src/store.ts`, `tests/store.test.ts` |
| A stranger does not learn that a note exists. The same id means nothing in another organization | `tests/store.test.ts` |
| An edit names a revision, and an old one is refused. Something that adds takes a `changeId`, and happens once | `tests/actions.test.ts` |
| No text is lost, whatever is done in whatever order | random steps in `tests/store.test.ts` |
| What somebody types on the page stays until it is saved, whatever they click and whoever else saves | random steps in `tests/state.test.ts`, `tests/browser/page.test.ts` |
| Each call that an agent chose is reported once, also when it was refused, and without anything that somebody wrote | `tests/actions.test.ts`, `tests/contract.test.ts` |
| A released tool keeps its name. If it changes, its `actionVersion` rises | `tests/contract.test.ts` |
| A released database step never changes | `tests/schema.test.ts` |
| Everything that others can call is in `catalogue.json` with a test | `tests/contract.test.ts`, `../../scripts/standard.mjs` |
| The package starts alone, with nothing that only development needs | `tests/package.test.ts` |
| No lost promises, import cycles, `any` or `!`, and at most 500 lines in a file | lint, `../../scripts/standard.mjs` |

These need judgment:

- What people and agents write is data. On the page it goes into `textContent` or `value`, never into HTML.
- A refusal says what to do next. Any other error is a bug, and nobody outside sees its text.
- Name a test in the catalogue only if it fails when the entry breaks. Break it once to find out.
- The page decides in `update` of `public/state.ts`, which asks nobody and draws nothing. So a test can try it without a browser.
- A second way to do the same thing gets copied. Change the first one, or delete it.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the
  check.
- A benchmark never fails a change. If `pnpm bench` says WORSE, say in the pull request why that is worth it.
- Look at what you built: call it as each person with `pnpm try`, and take a picture after a change of the page or panel.
- A bug fix starts with a test that fails without it. Commits read `type(scope): subject`.
- Releases are plain numbers. Raise `version` in `package.json`, merge, and publish a GitHub release `notes-v0.2.0`. The first part is the name of the folder.
- `../../scripts/standard.mjs` judges every product. Its original is `../../standard/standard.mjs`.
