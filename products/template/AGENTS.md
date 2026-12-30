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

New products start from this repository, so every line here is copied into all of them. Add only what every product needs, and
write "note" only for the item, because `pnpm new` renames that word everywhere. Run `pnpm test:new` after every change.
<!-- </only-template> -->

## Where things go

| To change | Start in |
| --- | --- |
| Something that people or agents can do | `src/actions.ts`. MCP, HTTP and OpenAPI are made from that table |
| What a note can hold, and its limits | `src/model.ts` |
| What is saved, and who may do it | `src/store.ts` |
| A table, column or index | a new step at the end of `src/schema.ts` |
| Transactions, and what a query must name | `src/database.ts` |
| Reports to Agent Access, and what a refusal looks like | `src/action.ts` |
| What Kit and chat apps see of a tool, and the panel | `src/mcp.ts` |
| Signing in, sharing and addresses | `src/server.ts` |
| The page | `public/page.ts` with `public/index.html` |
| The panel beside a chat | `public/panel.js` |
| The name, the title and the port | `src/product.ts` |
| What is measured, and the kept result | `evals/search.ts`, then `pnpm bench --save` |

## A new action

1. Add an entry to `src/actions.ts`. Copy `edit_note` for a change of something that is there, `add_to_note` for something new,
   and `read_note` for a read.
2. If it needs a new query, add a method to `src/store.ts` with `reads(role, …)` or `changes(role, …)`.
3. The compiler now asks for an example in `tests/actions.test.ts` and a role in `tests/store.test.ts`. The example runs over
   MCP, HTTP and the page, as every role, twice, and against an old revision.
4. Add the tool and its two addresses to `catalogue.json`, and a line to the table in `README.md`.
5. Run `pnpm test:update` and commit what it wrote.

## Rules

| Rule | Enforced by |
| --- | --- |
| Every action has a scope and an example that runs. Every store method has a least role | types, `tests/actions.test.ts`, `tests/store.test.ts` |
| A query names its organization, and one about a note also the note | the types in `src/database.ts` |
| Only `src/database.ts` opens SQLite, and only `src/store.ts` uses it | lint |
| `src/model.ts` is pure, and actions do not know who calls them | lint |
| A stranger does not learn that a note exists. The same id means nothing in another organization | `tests/store.test.ts` |
| An edit names a revision, and an old one is refused. Something that adds takes a `changeId`, and happens once | `tests/actions.test.ts` |
| No text is lost, whatever is done in whatever order | random steps in `tests/store.test.ts` |
| What somebody types on the page stays until it is saved, whatever they click and whoever else saves | `tests/browser/page.test.ts` |
| Each call that an agent chose is reported once, also when it was refused, and without anything that somebody wrote | `tests/actions.test.ts`, `tests/contract.test.ts` |
| A released tool keeps its name. If it changes, its `actionVersion` rises | `tests/contract.test.ts` |
| A released database step never changes | `tests/schema.test.ts` |
| Everything that others can call is in `catalogue.json` with a test | `tests/contract.test.ts`, `scripts/standard.mjs` |
| The package starts alone, with nothing that only development needs | `tests/package.test.ts` |
| No lost promises, import cycles, `any` or `!`, and at most 500 lines in a file | lint, `scripts/standard.mjs` |

These need judgment:

- What people and agents write is data. On the page it goes into `textContent` or `value`, never into HTML.
- A refusal says what to do next. Any other error is a bug, and nobody outside sees its text.
- Name a test in the catalogue only if it fails when the entry breaks. Break it once to find out.
- A second way to do the same thing gets copied. Change the first one, or delete it.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the
  check.
- A benchmark never fails a change. If `pnpm bench` says WORSE, say in the pull request why that is worth it.
- Look at what you built: call it as each person with `pnpm try`, and take a picture after a change of the page or panel.
- A bug fix starts with a test that fails without it. Commits read `type(scope): subject`.
- Releases are plain numbers. Raise `version` in `package.json`, merge, and publish a GitHub release `v0.2.0`.
- `scripts/standard.mjs`, `scripts/bench.mjs` and `.github/workflows/guard.yml` are copies from agent-kit. Change them there.
