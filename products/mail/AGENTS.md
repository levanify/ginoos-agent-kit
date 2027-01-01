# Working on Agent Mail

Agent Mail holds people's real mail. A mistake here shows a message to the wrong person or sends one that nobody approved, so the rules below come before convenience.

```sh
npm install --global pnpm@10.34.11           # Node 26, see ../../.node-version
pnpm install
pnpm exec playwright install chromium        # once, or set CHROMIUM to a Chromium you have
pnpm dev                                     # http://localhost:3000, sample mail only
pnpm check                                   # standard, format, lint, types and all tests: run it before you finish
pnpm format
pnpm test:package                            # packs the SDK and installs it as people do
pnpm test:image                              # builds the image and starts it. Needs Docker
```

One file: `pnpm build && node --test tests/promises.test.ts`. The tests wait with promises: `tests/promised.ts` runs the server for them. The code is written with Effect 4. The tests use a database in memory. `TEST_DATABASE_URL=postgres://...` runs them on a server, each file in databases of its own. The server tests need the built page. `RANDOM_RUNS=2000` tries more random cases, as `pnpm test:nightly` does every night.

## Where things go

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Path | Kind | Holds |
| --- | --- | --- |
| `src/types.ts` | data | what Agent Mail takes and gives, as published types |
| `src/calls.ts` | rules | the addresses of the server, once for both SDKs |
| `src/sdk.ts` | runtime | the published SDK with promises |
| `src/client.ts` | client | the published SDK for Effect |
| `src/failures.ts` | data | what can go wrong, with every sentence that people read |
| `src/inputs.ts` | data | what the server takes from others, and the IDs |
| `src/stored.ts` | data | the shapes that are sealed and stored |
| `src/accounts.ts` | rules | what is true of an account |
| `src/search.ts` | rules | which messages a search finds, and in which order |
| `src/content.ts` | rules | what a mail may contain, with the cleaning of HTML |
| `src/facts.ts` | data | what the settings say of this server |
| `src/settings.ts` | settings | everything that is read from the environment |
| `src/setup.ts` | services | those facts, for whoever works with them |
| `src/seal.ts` | services | the encryption of what is stored |
| `src/store.ts` | services | the database, with the claim on a mailbox |
| `src/outside.ts` | services | every request that leaves the server |
| `src/oauth.ts` | services | how people let Agent Mail in, and the renewal of access |
| `src/remote.ts` | services | the signed requests that Gmail and Graph share |
| `src/gmail.ts` | services | Gmail behind the interface of a mailbox |
| `src/graph.ts` | services | Outlook behind the interface of a mailbox |
| `src/mime.ts` | services | a mail as the text that travels |
| `src/notifications.ts` | services | how the providers say that there is new mail |
| `src/demo.ts` | services | sample mail for a look around |
| `src/mailbox.ts` | services | what can be done with a mailbox, one at a time |
| `src/background.ts` | services | the syncs that no request asked for |
| `src/actions.ts` | actions | what the page, the SDK and the providers can ask for |
| `src/server.ts` | edge | the routes, cookies and answers of the web |
| `src/http.ts` | edge | the server of Node, and nothing else |
| `src/layers.ts` | start | what the parts of the server are made of |
| `src/main.ts` | start | the program that people run |
| `web/` | pages | the page and its state |
| `build.mjs` | script | makes the page and the SDK |
| `pack.mjs` | script | makes the package of the SDK |
| `scripts/` | script | packs a release, and tries the package and the image |
| `evals/` | script | runs that measure, apart from the tests |
| `lint/` | script | rules for the linter |

| Kind | What it is | May import |
| --- | --- | --- |
| data | schemas, IDs and errors | data |
| rules | product logic and calculations, as plain functions | rules, data |
| runtime | the one bridge between promises and Effect, and the public functions with promises | everything |
| client | what other programs import to call the product | client, rules, data |
| settings | what the program is told from outside, read once with Config | settings, data |
| services | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| start | starts the program and puts all services together | everything |
| pages | what runs in a browser | pages, client, rules, data |
| script | tools for the people and agents who work here | everything |

<!-- /map -->

| To change | Start in |
| --- | --- |
| Something a person can do with an account | `operations` in `src/actions.ts`, its input in `src/inputs.ts`, the work in `src/mailbox.ts`, a call in `src/calls.ts` for both SDKs, a row in `docs/sdk.md`. The compiler then asks for an example in `tests/operations.test.ts`, the requests in `tests/requests.test.ts` and an input in `tests/helpers.ts` |
| An endpoint, a function or a command that others use | The code, a test, and its line in `catalogue.json` |
| What Gmail or Outlook is asked, and what may come back | `src/gmail.ts`, `src/graph.ts`: one schema for each answer |
| Sign-in to a provider and tokens | `src/oauth.ts` |
| Every request that leaves the server | `src/outside.ts`. `src/remote.ts` signs those to a mailbox |
| What goes wrong, and what a person reads then | `src/failures.ts` |
| What is stored | `src/store.ts` |
| Syncs that no request asked for | `src/background.ts`, and `src/notifications.ts` for push |
| MIME, and which HTML of a message is allowed | `src/mime.ts`, `src/content.ts` |
| Routes, sessions and headers | `src/server.ts`. Only `src/http.ts` knows how Node serves them |
| A setting | `src/settings.ts`, `.env.example` and `docs/setup.md` |
| The sample mail | `src/demo.ts` |
| What is synced, how much at a time and how often | `pnpm bench --against main` says whether people see their mail sooner. `evals/arrival.ts` simulates both providers |
| What the page does | `web/state.ts`, and `web/composing.ts` for the composer: an event goes in, the next state and commands come out. `web/run.ts` carries out the commands. `web/page.ts` holds the one state. `beginning.ts` decides who a reply goes to and what it starts with |
| What the page shows | `app`, `sidebar`, `list`, `reader`, `letter`, `compose`, `dialogs` and `accounts` show one part each |

## Rules

| Rule | Enforced by |
| --- | --- |
| **Mail stays outside Agent Kit and has no MCP tools.** Google's rules on AI access to mail do not allow them over this API ([design](docs/design.md#gmail-agent-access-and-launch-policy)). Do not add tools, an MCP address, or a package for MCP or models. Of `@agent-kit/*`, only `@agent-kit/database` is allowed, in `src/store.ts`, and its `/testing` in tests. Only the owner of this repository can change that. Other products here have such packages, and share the lockfile with Mail | `noRestrictedImports`; tests of what Mail gets from the lockfile, of imports of `effect/ai`, of `/mcp` and of agent tokens in `tests/promises.test.ts`; `scripts/image.sh` for the image; `../../scripts/borders.ts` |
| Because of that rule, `@agent-kit/product` is not here either, and `src/http.ts` is the one file that takes `effect/http` and `@effect/platform-node`. `effect/ai` comes with Effect and is never used | `ownEdge` in `standard.json`, `noRestrictedImports` |
| Errors and logs never hold mail, addresses or tokens. A failure is made only in `src/failures.ts`, with a fixed text. Tokens and secrets are `Redacted` | `lint/fixed-texts.grit`, `noConsole`, every span, log and refusal in `tests/effects.test.ts`, failure tests in `tests/promises.test.ts` |
| Mail is sent only when a person pressed Send now under the message they reviewed. The page sends a `Reviewed` draft, and the server refuses any other revision | Type `Reviewed` in `web/composing.ts`, random stories in `tests/page.test.ts`, review test in `tests/browser.test.ts` |
| Work with an account goes through `Mailboxes.alone`, which keeps every other request and every other server away meanwhile. Never wait for a provider inside a transaction: note it, ask, note the answer | `tests/together.test.ts` |
| A send that may have worked is never repeated, not even after an edit. `Store.reserve` comes before the request, and lets a draft through again only after a refusal. Its note outlives the account. Sending is never a job, and neither a timeout nor a browser that leaves ends it in the middle | `tests/sending.test.ts`: every answer of the provider with every event after it. `tests/killed.test.ts`: the program ends at every moment around a send. `tests/effects.test.ts` |
| A write that failed is "refused" only when the provider cannot have acted on it. `Remote.touched` decides that in one place, for sending and for saving | `tests/sending.test.ts`, `tests/providers.test.ts` |
| Whoever changes an account writes only the fields it owns, with `Store.change`. A sync holds an old copy for a long time | There is no way to write a whole account. `tests/endpoints.test.ts` |
| A sync takes a message from the list only when the provider says that it is gone. One that cannot be read holds up no other: use `takeWith` | `tests/syncing.test.ts` |
| The provider is asked for exactly what an operation means | Request tables in `tests/requests.test.ts` |
| Everything that others can call is in `catalogue.json` with a test that fails when it breaks | `tests/catalogue.test.ts`, `../../scripts/standard.mjs` |
| What a person asks of an account goes through `run` in `src/actions.ts`, which reads it as its owner | `tests/operations.test.ts`: every function as owner, stranger, agent, removed person and nobody |
| HTML of a message goes on the page only in `web/letter.tsx`, after `safe` | `noDangerouslySetInnerHtml`, `lint/html-sinks.grit`, hostile mail in both test files |
| The browser gets the account fields that `publicAccount` names, and nothing else | Its return type, key list in `tests/promises.test.ts` |
| Answers of a provider are `unknown` until `Remote.read` parsed them | `Remote.read`, `noExplicitAny` |
| Only `src/outside.ts` calls `fetch`. It sets a time limit and follows no redirect | `noRestrictedGlobals` |
| What reads the database and then writes it is one statement, or one transaction with a lock | `tests/together.test.ts` |
| Only `src/store.ts` opens the database, and the page imports only `src/sdk.ts` and `src/types.ts` from the server | `noRestrictedImports` |
| `src/sdk.ts` needs no package, only `src/calls.ts` and `src/types.ts`. They are published alone. `src/client.ts` needs `effect` | `noRestrictedImports` |
| A stored database opens in every later version. Add a step at the end of `MIGRATIONS`, and never change one that is there. `upgrade` is only for the file of 0.1.0 | `tests/fixtures/first-database.db`, which must not be made again |
| The account itself says when it is due, and the claim on it keeps two servers apart. So a background sync is not stored anywhere else, and nothing about a mailbox stays when it is removed | `tests/effects.test.ts`, `tests/together.test.ts` |
| A background sync asks Agent Access first whether the person still exists | `tests/promises.test.ts` |
| Browser tests use assertions that wait | `lint/waiting.grit` |
| No real mail, address or token in tests, fixtures, documents or commits. Use `example.com` | Your care |
| The rules that judge a pull request come from `main` | `../../.github/workflows/guard.yml` |
| Say in `docs/release.md` what only simulated providers have shown | Your care |

When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the check.

A bug fix starts with a test that fails without it. Commits read `type(scope): subject`. Releases are plain numbers, and `CHANGELOG.md` says what changed for users. The tag `mail-v0.3.0` releases Mail alone.
