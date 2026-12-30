# Working on Agent CRM

Use Node 26 (`.node-version`) and pnpm (`npm install --global pnpm@10.11.1`).

```sh
pnpm install
pnpm check                          # standard, format, lint, types, tests. Run it before you finish
pnpm format                         # fixes the format and what the linter can fix
pnpm build && pnpm test:browser     # run it after a change of the page. CHROME=/path/to/chrome uses that browser
pnpm build && pnpm demo             # http://localhost:4620 with sample data
```

`node --test tests/organizations.test.ts` runs one file, and needs no build.

## Where things go

| To change                                      | Start in                                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A field, or what a kind of record accepts      | `src/schema.ts`. The page, HTTP, OpenAPI, the tools and the client take it from there                |
| What a write does, receipts, history           | `src/crm.ts`                                                                                         |
| Who sees a record, and which links are allowed | `src/records.ts`                                                                                     |
| Who gets in, with Agent Access and without     | `src/people.ts`                                                                                      |
| Who belongs to an organization, roles, tokens  | `src/members.ts`, and `src/member.ts` for its commands                                               |
| What is stored                                 | A new step at the end of `src/migrations.ts`                                                         |
| A tool for agents                              | `src/tools.ts`, then `tests/contract/`                                                               |
| A route                                        | `src/http.ts` and `src/openapi.ts`, then `src/client.ts`                                             |
| A reason to refuse                             | `src/errors.ts`, then the table in `docs/integrations.md`                                            |
| The page                                       | `app/app.tsx` puts it together. Forms are in `app/forms`, what other apps can use in `src/views.tsx` |
| What tests start from                          | `tests/crew.ts` gives a server, organizations and people                                             |

## Rules

| Rule                                                                                                                | Enforced by                                                                   |
| ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A query names its organization. `db.of(organization)` fills it in, and is the only way to the rows                  | The type `Scoped` in `src/database.ts`, SQLite, `tests/organizations.test.ts` |
| Only `src/database.ts` opens SQLite                                                                                 | Lint, `noRestrictedImports`                                                   |
| `src/people.ts` alone turns a request into a `Session`. Nothing behind it knows Agent Access                        | Lint, `noRestrictedImports`                                                   |
| The page uses `src/client.ts` and `src/views.tsx`, and nothing else of the server                                   | Lint, `noRestrictedImports`                                                   |
| Released migrations never change. Add a step instead                                                                | Hashes in `tests/migrations.test.ts`                                          |
| An upgrade loses no record, revision, receipt or privacy                                                            | Databases of v0.1 and v0.2 in `tests/migrations.test.ts`                      |
| Tool names, inputs and contracts stay the same. Change the files in `tests/contract` only when agents should see it | `tests/contract.test.ts`                                                      |
| A refusal has a code from `REFUSALS`, and a code keeps its meaning                                                  | The type `RefusalCode`, `tests/contract.test.ts`                              |
| The same key gives the first receipt and writes once. Record, history, receipt and event are one transaction        | `tests/crm.test.ts`, `tests/organizations.test.ts`                            |
| A record that somebody may not see answers like one that does not exist                                             | `tests/crm.test.ts`, `tests/organizations.test.ts`                            |
| `version` in `src/version.ts` and `package.json` is the same                                                        | `tests/contract.test.ts`                                                      |
| No `any`, no `!`, no forgotten promise, no import cycle, at most 500 lines a file                                   | Lint, `scripts/standard.mjs`                                                  |

- Members are never deleted, because records and history name them. Whoever left is `former`.
- The digest of a receipt is made from the method, the path and the data. Old keys stop working if that changes.
- `scripts/standard.mjs` comes from the agent-kit repository. Do not edit it here.
- Tests run on the source, and say what a person or an agent can observe. Start with one that fails.
- Releases are plain numbers. Write what changed for users in `CHANGELOG.md`.
