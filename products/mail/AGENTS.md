# Working on Agent Mail

Agent Mail holds people's real mail. A mistake here shows a message to the wrong person or sends one that nobody approved, so the rules below come before convenience.

```sh
npm install --global pnpm@10.11.1            # Node 26, see .node-version
pnpm install
pnpm exec playwright install chromium        # once, or set CHROMIUM_PATH to a Chromium you have
pnpm dev                                     # http://localhost:3000, sample mail only
pnpm check                                   # standard, format, lint, types and all tests: run it before you finish
pnpm format
```

One file: `pnpm build && node --test tests/promises.test.ts`. The server tests need the built page.

## Where things go

| To change | Start in |
| --- | --- |
| Something a person can do with an account | `operation` and its input in `src/service.ts`, a method in `src/sdk.ts`, a row in `docs/sdk.md`, and an input in `tests/promises.test.ts` |
| What Gmail or Outlook is asked, and what may come back | `src/gmail.ts`, `src/graph.ts`: one schema for each answer |
| Sign-in to a provider, tokens, and every request that leaves the server | `src/auth.ts` |
| What is stored | `src/store.ts` |
| Syncs that no request asked for | `src/background.ts`, and `src/notifications.ts` for push |
| MIME, and which HTML of a message is allowed | `src/content.ts` |
| Routes, sessions and headers | `src/server.ts` |
| A setting | `src/main.ts`, `.env.example` and `docs/setup.md` |
| The sample mail | `src/demo.ts` |
| The page | `web/app.tsx` holds the state. `sidebar`, `list`, `reader`, `letter`, `compose`, `dialogs` and `accounts` show one part each. `beginning.ts` decides who a reply goes to and what it starts with |

## Rules

| Rule | Enforced by |
| --- | --- |
| **Mail stays outside Agent Kit and has no MCP tools.** Google's rules on AI access to mail do not allow them over this API ([design](docs/design.md#gmail-agent-access-and-launch-policy)). Do not add tools, an MCP address, or a package for MCP or models. Only the owner of this repository can change that | `noRestrictedImports`; tests of the lockfile, of `/mcp` and of agent tokens in `tests/promises.test.ts` |
| Errors and logs never hold mail, addresses or tokens. `MailError` has a fixed text, and only `src/main.ts` prints | `lint/mail-error-text.grit`, `noConsole`, failure tests in `tests/promises.test.ts` |
| Mail is sent only when a person pressed Send now under the message they reviewed. The page sends a `Reviewed` draft, and the server refuses any other revision | Type `Reviewed` in `web/compose.tsx`, review test in `tests/browser.test.ts` |
| A send that may have worked is never repeated. `Store.reserve` comes before the request | `tests/promises.test.ts`, `tests/providers.test.ts` |
| Work with an account goes through `Service.run`, which reads it as its owner | Isolation test in `tests/promises.test.ts`, for every operation |
| HTML of a message goes on the page only in `web/letter.tsx`, after `safe` | `noDangerouslySetInnerHtml`, `lint/html-sinks.grit`, hostile mail in both test files |
| The browser gets the account fields that `publicAccount` names, and nothing else | Its return type, key list in `tests/promises.test.ts` |
| Answers of a provider are `unknown` until `Remote.read` parsed them | `Remote.read`, `noExplicitAny` |
| Only `src/auth.ts` calls `fetch`. Its version sets a time limit and follows no redirect | `noRestrictedGlobals` |
| Only `src/store.ts` opens the database, and the page imports only `src/sdk.ts` from the server | `noRestrictedImports` |
| `src/sdk.ts` imports nothing. It is published alone | `noRestrictedImports` |
| A stored database opens in every later version. Add a step for a new column, and never edit a table in place | `tests/fixtures/first-database.db`, which must not be made again |
| A background sync asks Agent Access first whether the person still exists | `tests/promises.test.ts` |
| Browser tests use assertions that wait | `lint/waiting.grit` |
| No real mail, address or token in tests, fixtures, documents or commits. Use `example.com` | Your care |
| Say in `docs/release.md` what only simulated providers have shown | Your care |

A bug fix starts with a test that fails without it. Commits read `type(scope): subject`. Releases are plain numbers.
