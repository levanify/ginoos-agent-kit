# Working on Agent CRM

Use Node 26 (`.node-version`) and pnpm (`npm install --global pnpm@10.11.1`).

```sh
pnpm install
pnpm check                          # standard, format, lint, types, tests. Run it before you finish
pnpm format                         # fixes the format and what the linter can fix
pnpm build && pnpm test:browser     # run it after a change of the page. CHROMIUM=/path/to/chrome uses that browser
pnpm build && pnpm demo             # http://localhost:4620 with sample data
```

`node --test tests/organizations.test.ts` runs one file, and needs no build. Each test gets a new database: one in
memory, or one on the server that `TEST_DATABASE_URL=postgres://...` names. CI does both.
`pnpm test:failures` tries what goes wrong with every server one day, with every tool. It needs a real Postgres there.
`FC_RUNS=3000 node --test tests/random.test.ts` looks for rare cases, as `../../.github/workflows/nightly.yml` does.

## Where things go

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Kind | Where | What it is | May import |
| --- | --- | --- | --- |
| data | `src/model.ts`, `src/answers.ts`, `src/codes.ts`, `src/errors.ts` and 5 more | schemas, IDs and errors | data |
| rules | `src/rights.ts`, `src/records.ts`, `src/rules.ts`, `src/import.ts` and 1 more | product logic and calculations, as plain functions | rules, data |
| settings | `src/settings.ts` | what the program is told from outside, read once with Config | settings, data |
| services | `src/stored.ts`, `src/members.ts`, `src/directory.ts`, `src/people.ts` and 3 more | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | `src/actions.ts` | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | `src/tools.ts`, `src/openapi.ts`, `src/web.ts` | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| client | `src/calls.ts`, `src/today.ts` | what other programs import to call the product | client, rules, data |
| pages | `src/views.tsx`, `app/` | what runs in a browser | pages, client, rules, data |
| views | `src/panel.ts` | pages that the server draws | views, rules, data |
| start, runtime | `src/promises.ts`, `src/live.ts`, `src/server.ts`, `src/mcp.ts` and 5 more | starts the program and puts all services together | everything |

What each file holds stands in `map` of `standard.json`.

<!-- /map -->

| To change                                      | Start in                                                                                                                                       |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A field, or what a kind of record accepts      | `src/model.ts`. The page, HTTP, OpenAPI, the tools and the client take it from there                                                           |
| What a write does, keys for retries, history   | `src/crm.ts`                                                                                                                                   |
| Who sees a record, and which links are allowed | `src/rights.ts` and `src/records.ts`                                                                                                           |
| What a search finds, and in which order        | `src/search.ts`, then `tests/search.test.ts`                                                                                                   |
| Who gets in, with Agent Access and without     | `src/people.ts`. What it asks about others is in `src/directory.ts`                                                                            |
| Who belongs to an organization, roles, tokens  | `src/members.ts`, and `src/member.ts` for its commands                                                                                         |
| What is stored                                 | A new step at the end of `src/migrations.ts`. `src/sqlite.ts` only takes over files of old versions                                            |
| A tool or a route                              | `src/actions.ts`: one action has its tool, its route and its place in OpenAPI. Then its example in `tests/tools.test.ts`, and `catalogue.json` |
| A reason to refuse                             | `src/codes.ts` and `src/errors.ts`, then the table in `docs/integrations.md`                                                                   |
| A setting                                      | `src/settings.ts`, then README                                                                                                                 |
| Which services a program gets                  | `src/live.ts`                                                                                                                                  |
| What Kit shows of a record                     | `src/panel.ts`, then `tests/browser/panel.ts`                                                                                                  |
| What the page knows, and what a click does     | `app/model.ts` and `app/state.ts`, then `tests/page.test.ts`. `app/work.ts` asks the server                                                    |
| How the page looks                             | `app/app.tsx` puts it together. Forms are in `app/forms`, what other apps can use in `src/views.tsx`                                           |
| What tests start from                          | `tests/crew.ts` gives a server, organizations and people                                                                                       |

## Rules

| Rule                                                                                                                                                                                                                               | Enforced by                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A query names its organization as `$1`. `stored.of(organization)` fills it in, and is the only way to the rows. Rules on rows hide those of others from a query that asks for them. A new table needs `own` in `src/migrations.ts` | The type `Scoped` in `src/stored.ts`, Postgres, `tests/organizations.test.ts` |
| What is written because of what was read is in one `write`, which has the organization to itself. `read` cannot write                                                                                                              | Postgres, `tests/concurrent.test.ts`                                          |
| Only `src/stored.ts` asks the database, and only `src/live.ts` opens it                                                                                                                                                            | Lint, `.oxlintrc.json`                                                   |
| Only `src/people.ts` and `src/directory.ts` ask Agent Access about people. Everything behind them works with a `Session`                                                                                                           | Lint, `.oxlintrc.json`                                                   |
| The page uses the model, the rules, `src/calls.ts` and `src/views.tsx`, and nothing else of the server                                                                                                                             | Folder map, `../../scripts/standard.mjs`                                      |
| Released migrations never change. Add a step instead                                                                                                                                                                               | Hashes in `tests/migrations.test.ts`                                          |
| An upgrade loses no record, revision, receipt or privacy                                                                                                                                                                           | Files of v0.1, v0.2 and v0.3 in `tests/migrations.test.ts`                    |
| Tool names, inputs and contracts stay the same. `UPDATE_CONTRACT=1` changes `tests/kit-contract.json`, only for what agents should see                                                                                             | `tests/contract.test.ts`                                                      |
| A refusal has a code from `REFUSALS`, and a code keeps its meaning                                                                                                                                                                 | The type `RefusalCode`, `tests/contract.test.ts`                              |
| The same key gives the first receipt and writes once. Record, history, receipt and event are one transaction                                                                                                                       | `tests/crm.test.ts`, `tests/organizations.test.ts`                            |
| A record that somebody may not see answers like one that does not exist                                                                                                                                                            | `tests/tools.test.ts`, `tests/random.test.ts`                                 |
| A request asks Agent Access about its own person and the members it names. Only `workspace` and `settings` read everybody, once a minute                                                                                           | `tests/directory.test.ts`                                                     |
| Each action of an agent is reported once, through every door, and never with something that somebody wrote. A request reaches `Crm` only through `act` of its `Caller`                                                             | The type `Entered` in `src/people.ts`, `tests/actions.test.ts`                |
| Every tool has an example that runs as every role, twice and with old state                                                                                                                                                        | The type `Record<ToolName, Example>` in `tests/tools.test.ts`                 |
| `catalogue.json` has every tool, endpoint, export, command and panel                                                                                                                                                              | `tests/catalogue.test.ts`, `../../scripts/standard.mjs`                       |
| `version` in `src/version.ts` and `package.json` is the same                                                                                                                                                                       | `tests/contract.test.ts`                                                      |
| No `any`, no `!`, no forgotten promise, no import cycle, at most 500 lines a file                                                                                                                                                  | Lint, `../../scripts/standard.mjs`                                            |

- Effect: read `node_modules/effect/LLMS.md` before you write it. The rules are in agent-kit/docs/effect.md.
- What people wrote is never in a log. An unexpected error is logged by its name and its place only.
- Members are never deleted, because records and history name them. Whoever left is `former`.
- The digest of a receipt is made from the method, the path and the data. Old keys stop working if that changes.
- `../../scripts/standard.mjs` judges every product.
- Tests run on the source, and say what a person or an agent can observe. Start with one that fails.
- Releases are plain numbers. Write what changed for users in `CHANGELOG.md`. The tag `crm-v0.5.2` releases CRM alone.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the check.
