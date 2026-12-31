# Working on Agent Mail

Agent Mail holds people's real mail. A mistake here shows a message to the wrong person or sends one that nobody approved, so the rules below come before convenience.

```sh
npm install --global pnpm@10.11.1            # Node 26, see .node-version
pnpm install
pnpm exec playwright install chromium        # once, or set CHROMIUM to a Chromium you have
pnpm dev                                     # http://localhost:3000, sample mail only
pnpm check                                   # standard, format, lint, types and all tests: run it before you finish
pnpm format
```

One file: `pnpm build && node --test tests/promises.test.ts`. The tests use a database in memory. `TEST_DATABASE_URL=postgres://...` runs them on a server, each file in databases of its own. The server tests need the built page. `RANDOM_RUNS=2000` tries more random cases, as the nightly run does.

## Where things go

| To change | Start in |
| --- | --- |
| Something a person can do with an account | `operation` and its input in `src/service.ts`, a method in `src/sdk.ts`, a row in `docs/sdk.md`. The compiler then asks for an example in `tests/operations.test.ts`, the requests in `tests/requests.test.ts` and an input in `tests/helpers.ts` |
| An endpoint, a function or a command that others use | The code, a test, and its line in `catalogue.json` |
| What Gmail or Outlook is asked, and what may come back | `src/gmail.ts`, `src/graph.ts`: one schema for each answer |
| Sign-in to a provider, tokens, and every request that leaves the server | `src/auth.ts` |
| What is stored | `src/store.ts` |
| Syncs that no request asked for | `src/background.ts`, and `src/notifications.ts` for push |
| MIME, and which HTML of a message is allowed | `src/content.ts` |
| Routes, sessions and headers | `src/server.ts` |
| A setting | `src/main.ts`, `.env.example` and `docs/setup.md` |
| The sample mail | `src/demo.ts` |
| What is synced, how much at a time and how often | `pnpm bench --against main` says whether people see their mail sooner. `evals/arrival.ts` simulates both providers |
| The page | `web/app.tsx` holds the state. `sidebar`, `list`, `reader`, `letter`, `compose`, `dialogs` and `accounts` show one part each. `beginning.ts` decides who a reply goes to and what it starts with |

## Rules

| Rule | Enforced by |
| --- | --- |
| **Mail stays outside Agent Kit and has no MCP tools.** Google's rules on AI access to mail do not allow them over this API ([design](docs/design.md#gmail-agent-access-and-launch-policy)). Do not add tools, an MCP address, or a package for MCP or models. Of `@agent-kit/*`, only `@agent-kit/database` is allowed, in `src/store.ts`, and its `/testing` in tests. Only the owner of this repository can change that | `noRestrictedImports`; tests of the lockfile, of `/mcp` and of agent tokens in `tests/promises.test.ts` |
| Errors and logs never hold mail, addresses or tokens. `MailError` has a fixed text, and only `src/main.ts` prints | `lint/mail-error-text.grit`, `noConsole`, failure tests in `tests/promises.test.ts` |
| Mail is sent only when a person pressed Send now under the message they reviewed. The page sends a `Reviewed` draft, and the server refuses any other revision | Type `Reviewed` in `web/compose.tsx`, review test in `tests/browser.test.ts` |
| Work with an account goes through `Service.alone`, which keeps every other request and every other server away meanwhile. Never wait for a provider inside a transaction: note it, ask, note the answer | `tests/together.test.ts` |
| A send that may have worked is never repeated, not even after an edit. `Store.reserve` comes before the request, and lets a draft through again only after a refusal. Its note outlives the account | `tests/sending.test.ts`: every answer of the provider with every event after it |
| A write that failed is "refused" only when the provider cannot have acted on it. `Remote.touched` decides that in one place, for sending and for saving | `tests/sending.test.ts`, `tests/providers.test.ts` |
| Whoever changes an account writes only the fields it owns, with `Store.change`. A sync holds an old copy for a long time | There is no way to write a whole account. `tests/endpoints.test.ts` |
| A sync takes a message from the list only when the provider says that it is gone. One that cannot be read holds up no other: use `Remote.take` | `tests/syncing.test.ts` |
| The provider is asked for exactly what an operation means | Request tables in `tests/requests.test.ts` |
| Everything that others can call is in `catalogue.json` with a test that fails when it breaks | `tests/catalogue.test.ts`, `scripts/standard.mjs` |
| Work with an account goes through `Service.run`, which reads it as its owner | `tests/operations.test.ts`: every function as owner, stranger, agent, removed person and nobody |
| HTML of a message goes on the page only in `web/letter.tsx`, after `safe` | `noDangerouslySetInnerHtml`, `lint/html-sinks.grit`, hostile mail in both test files |
| The browser gets the account fields that `publicAccount` names, and nothing else | Its return type, key list in `tests/promises.test.ts` |
| Answers of a provider are `unknown` until `Remote.read` parsed them | `Remote.read`, `noExplicitAny` |
| Only `src/auth.ts` calls `fetch`. Its version sets a time limit and follows no redirect | `noRestrictedGlobals` |
| What reads the database and then writes it is one statement, or one transaction with a lock. Await every promise | `tests/together.test.ts` |
| Only `src/store.ts` opens the database, and the page imports only `src/sdk.ts` from the server | `noRestrictedImports` |
| `src/sdk.ts` imports nothing. It is published alone | `noRestrictedImports` |
| A stored database opens in every later version. Add a step at the end of `MIGRATIONS`, and never change one that is there. `upgrade` is only for the file of 0.1.0 | `tests/fixtures/first-database.db`, which must not be made again |
| A background sync asks Agent Access first whether the person still exists | `tests/promises.test.ts` |
| Browser tests use assertions that wait | `lint/waiting.grit` |
| No real mail, address or token in tests, fixtures, documents or commits. Use `example.com` | Your care |
| The rules that judge a pull request come from `main`. `scripts/standard.mjs` and `guard.yml` are copies of agent-kit and are never edited here | `.github/workflows/guard.yml` |
| Say in `docs/release.md` what only simulated providers have shown | Your care |

When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the check.

A bug fix starts with a test that fails without it. Commits read `type(scope): subject`. Releases are plain numbers, and `CHANGELOG.md` says what changed for users.
