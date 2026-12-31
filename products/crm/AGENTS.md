# Working on Agent CRM

Use Node 26 (`.node-version`) and pnpm (`npm install --global pnpm@10.11.1`).

```sh
pnpm install
pnpm check                          # standard, format, lint, types, tests. Run it before you finish
pnpm format                         # fixes the format and what the linter can fix
pnpm build && pnpm test:browser     # run it after a change of the page. CHROMIUM=/path/to/chrome uses that browser
pnpm build && pnpm demo             # http://localhost:4620 with sample data
```

`node --test tests/organizations.test.ts` runs one file, and needs no build. With `TEST_DATABASE_URL=postgres://...` each test
gets a new database on that server, and without it one in memory. CI does both. `FC_RUNS=3000 node --test tests/random.test.ts` looks for
rare cases, as `.github/workflows/nightly.yml` does.

## Where things go

| To change                                      | Start in                                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A field, or what a kind of record accepts      | `src/schema.ts`. The page, HTTP, OpenAPI, the tools and the client take it from there                |
| What a write does, receipts, history           | `src/crm.ts`                                                                                         |
| Who sees a record, and which links are allowed | `src/records.ts`                                                                                     |
| What a search finds, and in which order        | `src/search.ts`, then `tests/search.test.ts`                                                         |
| Who gets in, with Agent Access and without     | `src/people.ts`. What it asks about others is in `src/directory.ts`                                  |
| Who belongs to an organization, roles, tokens  | `src/members.ts`, and `src/member.ts` for its commands                                               |
| What is stored                                 | A new step at the end of `src/migrations.ts`. `src/sqlite.ts` only takes over files of old versions  |
| A tool for agents                              | `src/tools.ts`, then its example in `tests/tools.test.ts`, and `catalogue.json`                      |
| A route                                        | `src/http.ts` and `src/openapi.ts`, then `src/client.ts` and `catalogue.json`                        |
| A reason to refuse                             | `src/errors.ts`, then the table in `docs/integrations.md`                                            |
| What Kit shows of a record                     | `src/panel.ts`, then `tests/browser/panel.ts`                                                        |
| The page                                       | `app/app.tsx` puts it together. Forms are in `app/forms`, what other apps can use in `src/views.tsx` |
| What tests start from                          | `tests/crew.ts` gives a server, organizations and people                                             |

## Rules

| Rule                                                                                                                                                                                                                           | Enforced by                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| A query names its organization as `$1`. `db.of(organization)` fills it in, and is the only way to the rows. Rules on rows hide those of others from a query that asks for them. A new table needs `own` in `src/migrations.ts` | The type `Scoped` in `src/database.ts`, Postgres, `tests/organizations.test.ts` |
| What is written because of what was read is in one `write`, which has the organization to itself. `read` cannot write                                                                                                          | Postgres, `tests/concurrent.test.ts`                                            |
| Only `src/database.ts` opens the database                                                                                                                                                                                      | Lint, `noRestrictedImports`                                                     |
| Only `src/people.ts` and `src/directory.ts` ask Agent Access about people. Everything behind them works with a `Session`                                                                                                       | Lint, `noRestrictedImports`                                                     |
| The page uses `src/client.ts` and `src/views.tsx`, and nothing else of the server                                                                                                                                              | Lint, `noRestrictedImports`                                                     |
| Released migrations never change. Add a step instead                                                                                                                                                                           | Hashes in `tests/migrations.test.ts`                                            |
| An upgrade loses no record, revision, receipt or privacy                                                                                                                                                                       | Files of v0.1, v0.2 and v0.3 in `tests/migrations.test.ts`                      |
| Tool names, inputs and contracts stay the same. `UPDATE_CONTRACT=1` changes `tests/kit-contract.json`, only for what agents should see                                                                                         | `tests/contract.test.ts`                                                        |
| A refusal has a code from `REFUSALS`, and a code keeps its meaning                                                                                                                                                             | The type `RefusalCode`, `tests/contract.test.ts`                                |
| The same key gives the first receipt and writes once. Record, history, receipt and event are one transaction                                                                                                                   | `tests/crm.test.ts`, `tests/organizations.test.ts`                              |
| A record that somebody may not see answers like one that does not exist                                                                                                                                                        | `tests/tools.test.ts`, `tests/random.test.ts`                                   |
| A request asks Agent Access about its own person and the members it names. Only `workspace` and `settings` read everybody, once a minute                                                                                       | `tests/directory.test.ts`                                                       |
| Each action of an agent is reported once, through every door, and never with something that somebody wrote. A request reaches `Crm` only through `act` of its `Caller`                                                         | The type `Entered` in `src/people.ts`, `tests/actions.test.ts`                  |
| Every tool has an example that runs as every role, twice and with old state                                                                                                                                                    | The type `Record<ToolName, Example>` in `tests/tools.test.ts`                   |
| `catalogue.json` names a test for every tool, endpoint, export, command and panel                                                                                                                                              | `tests/catalogue.test.ts`, `scripts/standard.mjs`                               |
| `version` in `src/version.ts` and `package.json` is the same                                                                                                                                                                   | `tests/contract.test.ts`                                                        |
| No `any`, no `!`, no forgotten promise, no import cycle, at most 500 lines a file                                                                                                                                              | Lint, `scripts/standard.mjs`                                                    |

- Members are never deleted, because records and history name them. Whoever left is `former`.
- The digest of a receipt is made from the method, the path and the data. Old keys stop working if that changes.
- `scripts/standard.mjs` comes from the agent-kit repository. Do not edit it here.
- Tests run on the source, and say what a person or an agent can observe. Start with one that fails.
- Releases are plain numbers. Write what changed for users in `CHANGELOG.md`.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the check.
