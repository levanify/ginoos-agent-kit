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

| Path                 | Kind     | Holds                                                                                        |
| -------------------- | -------- | -------------------------------------------------------------------------------------------- |
| `src/model.ts`       | data     | Records of every kind: what creates one, what edits one, and what a list can be narrowed by. |
| `src/answers.ts`     | data     | What CRM gives back, for those who read it again.                                            |
| `src/codes.ts`       | data     | The codes of refusals, with their status.                                                    |
| `src/errors.ts`      | data     | Each refusal as an error.                                                                    |
| `src/reading.ts`     | data     | Reads input with a schema, and says what is wrong with it.                                   |
| `src/session.ts`     | data     | Who asks, in which organization, and through what.                                           |
| `src/migrations.ts`  | data     | The steps of the database. Released ones never change.                                       |
| `src/sqlite.ts`      | data     | How the file of an earlier version is taken over.                                            |
| `src/version.ts`     | data     | The version of the package.                                                                  |
| `src/rights.ts`      | rules    | Who sees a record, and who may make it private.                                              |
| `src/records.ts`     | rules    | The records that one member sees, and what a save does to them.                              |
| `src/rules.ts`       | rules    | Links between records, days in a time zone, and which follow-ups are open.                   |
| `src/import.ts`      | rules    | Reads a CSV of people, and finds those that are new.                                         |
| `src/search.ts`      | rules    | Finds a name as people type it.                                                              |
| `src/settings.ts`    | settings | Everything that the programs are told from outside.                                          |
| `src/stored.ts`      | services | The only way to the rows of an organization.                                                 |
| `src/members.ts`     | services | Who is or was in an organization, and their tokens.                                          |
| `src/directory.ts`   | services | Brings the members up to date with Agent Access.                                             |
| `src/people.ts`      | services | Who sent a request.                                                                          |
| `src/crm.ts`         | services | What a member can do, with keys for retries and the history.                                 |
| `src/restriction.ts` | services | Takes back what was shown to too many people.                                                |
| `src/demo.ts`        | services | Fictional work for the demo.                                                                 |
| `src/actions.ts`     | actions  | Everything that agents, programs and the page can do, once.                                  |
| `src/tools.ts`       | edge     | The actions as tools, for agents directly and through Agent Kit.                             |
| `src/openapi.ts`     | edge     | The actions as a document of the HTTP API.                                                   |
| `src/web.ts`         | edge     | Every address of the server.                                                                 |
| `src/panel.ts`       | views    | The record view that Agent Kit opens.                                                        |
| `src/calls.ts`       | client   | Calls a CRM over HTTP, with Effect.                                                          |
| `src/today.ts`       | client   | Days and open follow-ups by the clock of whoever asks.                                       |
| `src/promises.ts`    | runtime  | The client and the checks of input for others, with promises.                                |
| `src/client.ts`      | index    | What the package exports.                                                                    |
| `src/effect.ts`      | index    | What the package exports as ./effect, for programs on Effect.                                |
| `src/schema.ts`      | index    | What the package exports as ./schema.                                                        |
| `src/views.tsx`      | pages    | Parts of pages that other apps use too, exported as ./react.                                 |
| `src/live.ts`        | start    | Puts the services together. Every program takes them from here.                              |
| `src/server.ts`      | start    | Starts the server.                                                                           |
| `src/mcp.ts`         | start    | Starts MCP over stdio.                                                                       |
| `src/member.ts`      | start    | The command for members.                                                                     |
| `src/backup.ts`      | start    | The command that copies the database.                                                        |
| `src/privacy.ts`     | start    | The command that finds and restricts linked tasks.                                           |
| `src/database.ts`    | start    | An open database for programs with promises.                                                 |
| `src/http.ts`        | start    | The server as a function, for programs with promises.                                        |
| `app/`               | pages    | The page: one model in state.ts, and the parts that draw it.                                 |
| `tests/`             | tests    | Tests, with every answer word for word in answers.test.ts and answers-mcp.test.ts.           |
| `evals/`             | script   | The benchmark of search.                                                                     |
| `scripts/`           | script   | packs a release, and tries the package and the image                                         |

| Kind     | What it is                                                                         | May import                                   |
| -------- | ---------------------------------------------------------------------------------- | -------------------------------------------- |
| data     | schemas, IDs and errors                                                            | data                                         |
| rules    | product logic and calculations, as plain functions                                 | rules, data                                  |
| settings | what the program is told from outside, read once with Config                       | settings, data                               |
| services | rights, transactions, jobs and calls to other systems                              | services, rules, data, settings              |
| actions  | one definition for each thing that an agent or a program can do                    | actions, services, rules, data               |
| edge     | MCP, HTTP and commands: takes a call and gives it to an action                     | edge, actions, data, settings, views, client |
| views    | pages that the server draws                                                        | views, rules, data                           |
| client   | what other programs import to call the product                                     | client, rules, data                          |
| runtime  | the one bridge between promises and Effect, and the public functions with promises | everything                                   |
| index    | what a package shows to others: only export lines                                  | what it shows                                |
| pages    | what runs in a browser                                                             | pages, client, rules, data                   |
| start    | starts the program and puts all services together                                  | everything                                   |
| tests    | tests, and what only they use                                                      | everything                                   |
| script   | tools for the people and agents who work here                                      | everything                                   |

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
| Only `src/stored.ts` asks the database, and only `src/live.ts` opens it                                                                                                                                                            | Lint, `noRestrictedImports`                                                   |
| Only `src/people.ts` and `src/directory.ts` ask Agent Access about people. Everything behind them works with a `Session`                                                                                                           | Lint, `noRestrictedImports`                                                   |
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
| `catalogue.json` names a test for every tool, endpoint, export, command and panel                                                                                                                                                  | `tests/catalogue.test.ts`, `../../scripts/standard.mjs`                       |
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
