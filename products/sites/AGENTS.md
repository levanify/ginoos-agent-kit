# Working on Agent Sites

[The guide at the top](../../AGENTS.md) holds here too: installing, checks, commits, releases, and when to stop and ask.

```sh
pnpm dev       # http://localhost:8787, and prints an owner key
pnpm check     # the standard, lint, types and tests
pnpm format    # fixes the format
```

One test file: `pnpm vitest run --project unit packages/core/test/publish.test.ts`. The browser tests use Chrome; `CHROMIUM` names another one.

| After a change to | Also run |
| --- | --- |
| Storage or SQL | `pnpm test:containers`, which needs Docker |
| A tool, or how the server starts and stops | `pnpm test:failures`: what goes wrong with every server one day, tried with every tool. It needs a real Postgres in `TEST_DATABASE_URL` |
| Publishing, versions, trash or `packages/format` | `RUNS=1000 pnpm vitest run --project unit properties`, as CI does each night with more |
| The guide in `packages/core/src/mcp`, `packages/cli/plugin` or a version | `node scripts/build-plugin.ts && pnpm format`, and commit what it writes |
| `packages/client`, the preview, `../../packages/product` or the client of Agent Access | `pnpm build`, and commit what it writes |
| `infra/` | `pnpm test:infra`, which needs Docker |
| The image or the packed command | `pnpm test:image`, which needs Docker, or `pnpm test:package` |

[`docs/design.md`](docs/design.md) says how it fits together. All behaviour is in `packages/core`; a folder in `targets/`
only stores bytes, runs SQL, sends requests and gives a tick.

## Where things go

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Kind | Where | What it is | May import |
| --- | --- | --- | --- |
| data | `packages/format/src/`, `packages/format/src/index.ts`, `packages/client/src/generated/`, `packages/core/src/contracts.ts` and 16 more | schemas, IDs and errors | data |
| rules | `packages/core/src/actors.ts`, `packages/core/src/search.ts`, `packages/core/src/data/access.ts`, `packages/core/src/sites/check.ts` and 10 more | product logic and calculations, as plain functions | rules, data |
| settings | `packages/core/src/config.ts`, `packages/cli/src/settings.ts`, `targets/node/src/settings.ts` | what the program is told from outside, read once with Config | settings, data |
| services | `packages/core/src/people.ts`, `packages/core/src/sessions.ts`, `packages/core/src/standing.ts`, `packages/core/src/log.ts` and 7 more | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | `packages/core/src/page-data.ts`, `packages/core/src/mcp/tool.ts`, `packages/core/src/mcp/tools/`, `packages/cli/src/commands.ts` | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | `packages/core/src/mcp/`, `packages/core/src/console/`, `packages/core/src/http/`, `targets/node/src/http.ts` | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| pages | `packages/client/src/`, `packages/core/src/mcp/preview/`, `examples/` | what runs in a browser | pages, client, rules, data |
| start, runtime | `packages/core/src/platform.ts`, `packages/cli/src/cli.ts`, `targets/node/src/server.ts`, `targets/node/src/main.ts` and 3 more | starts the program and puts all services together | everything |

What each file holds stands in `map` of `standard.json`.

<!-- /map -->

| To change | Start in |
| --- | --- |
| Types, and what each service promises | `packages/core/src/contracts.ts`; what a server must supply is in `ports.ts` |
| Who may do what | `actors.ts` and `sites/access.ts` for sites, `data/access.ts` for documents |
| Versions, approvals and publishing | `sites/versions.ts`. Then the tables in `publish.test.ts` and the model in `properties.test.ts` |
| Something an agent can do | `mcp/tools/`, with `tool()`. Then an example in `tools.test.ts` and an entry in `catalogue.json` |
| What Agent Access is told of a call | `tool()` in `mcp/tool.ts`, through which every call passes, and `importSite` in `packages/core/src/http/index.ts` |
| The preview in a chat | `mcp/preview/view.ts` and `mcp/tools/preview.ts` |
| An address of the server | `http/` and `packages/core/src/http/index.ts`. Then an example in `endpoints.test.ts` and an entry in `catalogue.json` |
| A page or button of the console | `console/pages/`; what a button does is in `site-actions.ts` |
| A field of `site.json` | `packages/format/src/index.ts`, with a default, for every version stored before it existed |
| A table or column | A new step at the end of its list in `db/schema.ts` |
| A kind of activity, or an error code | `ActivityDetails` in `contracts.ts`, a class in `errors.ts` |
| How a store or a library is called | `attempt` and `certain` in `library.ts`, which turn its promise into an Effect |
| A command | `COMMANDS` in `packages/cli/src/cli.ts`, and an entry in `catalogue.json` |
| A cloud or a database | A folder in `targets/` that supplies `ports.ts` and runs `packages/core/test/conformance.ts` |
| A release | The version in every `package.json`, the plugin (see above), and what changed for users in `CHANGELOG.md`. The tag `sites-v<version>` releases Sites alone and attaches the command |

## Rules

| Rule | Enforced by |
| --- | --- |
| A package imports only what it may, and never the files of another package | `architecture.test.ts` |
| Each table is written by its owner, and only there | `architecture.test.ts` |
| `core`, `format` and `client` run in Workers and browsers: no `node:`, `Buffer` or `process` | Lint, on those folders |
| SQL gives the same on SQLite, Postgres, D1 and Durable Objects | `conformance.ts`, on every target. Postgres runs in the CI job `test:containers` |
| A shipped step of the database never changes, and an upgrade keeps every row | `migrations.test.ts` |
| Publishing needs the role, the scope `publish` and what was reviewed. Two at once cannot both win | `publish.test.ts`: every combination, and somebody else at work at every step |
| After any steps by anybody, only what was allowed has happened | `properties.test.ts` |
| A change is saved only if whoever makes it still may: `stillAllowed` in the batch | `sites-rights.test.ts`: every change, and the right gone before every step |
| Every tool needs its scope and role, stays in its organization, can be sent twice, and is reported once | The table in `tools.test.ts`, which does not compile without a new tool |
| Every address answers a stranger, an outsider and each role as it should | The table in `endpoints.test.ts`, which has every address of the catalogue |
| Released tools keep their names, inputs and contracts | `contract.test.ts`. If a change is meant, raise its `actionVersion` and run it with `UPDATE_CONTRACT=1` |
| Tools, addresses, exported functions, commands and panels are in `catalogue.json` | `catalogue.test.ts` and `endpoints.test.ts` |
| An address that a preview ever had still opens it | `preview.test.ts` |
| A purge leaves nothing of a site in any table | `sites-trash.test.ts` |
| The plugin is what the script writes, with the version of the command | `plugin.test.ts` |
| Every `package.json` has the same version | `../../scripts/borders.ts` |
| Files stay short, types stay strict, and nothing is silenced without a reason | `../../scripts/standard.mjs` |

These need judgment:

- If a fix is needed on one cloud only, the contract in `ports.ts` is leaking. Fix it there.
- Services check who is asking. `sites.unchecked` asks nobody: use it only for a site that the caller has already opened.
- Who people are is Agent Access's. Never store an email address or decide by one, and never take a principal apart.
- What changes a table and its entry in the activity (`logged`) go in one batch, with `guard()` for what must still be true.
- Never log, report or keep in the activity: contents of documents, values of secrets, tokens.
- An expected failure is a `SiteError` that says what to do next: `return yield* refuse("not_found", "...")`. Anything else
  is a defect, a bug of ours: `Effect.die`. Whoever asked hears "Something went wrong", and never its text.
- Work whose failure must not stop the rest, such as one source or one site of the trash, goes through `contained` in `log.ts`.
- Whatever waits for a service has a limit on time. `targets/node/test/faults.ts` has services that are silent, for its test.
- JSON from our own tables is read with `stored.ts`, all other JSON with `parseJson` and a Schema.
- On Cloudflare a request must never wait for work that another request began: that one may be cancelled
  (`requests.test.ts`). The client of Agent Access may share a question, because `waitUntil` keeps it going.
- `packages/client/src/client.ts` stays without Effect, because browsers load it.
- Validate where data enters: HTTP, MCP, archives. What our own code stored is trusted.
- What servers have stored keeps working. A new field of an archive is optional or has a default.
- Tests use a service, a request or a browser, not private functions.
