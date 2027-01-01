# Working on Agent Access

Read `docs/design.md` first. Then make the change, and run `pnpm check` until it passes. It is what CI runs, and it
decides whether a change is done. Nobody reads every change, so what it does not check has to be right by itself.

## Where things go

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Kind | Where | What it is | May import |
| --- | --- | --- | --- |
| data | `packages/client/src/api.ts`, `packages/client/src/types.ts`, `packages/client/src/effect/errors.ts`, `packages/client/src/effect/schemas.ts` and 13 more | schemas, IDs and errors | data |
| rules | `packages/client/src/roles.ts`, `packages/core/src/config.ts`, `packages/core/src/currency.ts`, `packages/core/src/network.ts` and 11 more | product logic and calculations, as plain functions | rules, data |
| settings | `packages/client/src/effect/settings.ts`, `packages/cli/src/environment.ts`, `targets/node/src/environment.ts` | what the program is told from outside, read once with Config | settings, data |
| services | `packages/client/src/effect/`, `packages/core/src/tokens.ts`, `packages/core/src/mail.ts`, `packages/core/src/stripe.ts` and 10 more | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | `packages/core/src/payments.ts`, `packages/core/src/places.ts`, `packages/core/src/api.ts`, `packages/core/src/operator.ts` and 5 more | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | `packages/core/src/access.ts`, `packages/core/src/http/page.tsx`, `packages/core/src/auth/index.ts`, `packages/core/src/portal/` | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| pages | `packages/client/src/share-element.ts`, `packages/client/src/share-words.ts` | what runs in a browser | pages, client, rules, data |
| views | `packages/core/src/auth/pages.tsx`, `packages/core/src/auth/choices.tsx`, `packages/core/src/portal/views/` | pages that the server draws | views, rules, data |
| start, runtime | `packages/client/src/promises.ts`, `packages/core/src/promises.ts`, `packages/cli/src/main.ts`, `packages/cli/src/promises.ts` and 2 more | starts the program and puts all services together | everything |

What each file holds stands in `map` of `standard.json`.

<!-- /map -->

| What you change | Where |
| --- | --- |
| What the server and the projects say to each other | `packages/client/src/api.ts` and `packages/client/src/effect/schemas.ts`, then `packages/core/src/inputs.ts` and `api.ts` |
| What the CLI and scripts ask of the server | `OperatorApi` in `packages/client/src/api.ts`, then `packages/core/src/inputs.ts` and `operator.ts` |
| A rule about people, organizations, projects or agents | one file for each in `packages/core/src/directory/` |
| Which products somebody may use in Kit | `packages/core/src/directory/products.ts` |
| Whom a token speaks for | `packages/core/src/directory/agents.ts` |
| A page of the portal | what a button does in `packages/core/src/portal/work/`, what people see in `portal/views/` |
| Signing in and consent | `packages/core/src/auth/`. Only `better.ts` and `servers.ts` know the library that signs people in |
| A table or column | a new step at the end of `packages/core/src/db/schema.ts` |
| What a cloud supplies | `packages/core/src/ports.ts`, then `targets/`. Ports give promises, so that a host needs no Effect |
| A command | its line in `packages/cli/src/commands.ts`, then `packages/cli/src/work/` |
| A setting of the server | `packages/core/src/config.ts`, or `targets/node/src/parts/settings.ts` for Node alone |
| What a product imports | `packages/client/src/effect/`, then `promises.ts` for those without Effect |
| An operation, page or button | also its row in `packages/core/test/operations.test.ts` or `pages.test.ts`, which the compiler or a test asks for |
| Anything that others call | also `catalogue.json` |
| What opens something: a code, link, token, pass or key | also its row in `packages/core/test/ends.test.ts` |
| A test of behavior | `packages/core/test/`, over HTTP with `support.ts`, or with everybody in `cast.ts` |
| A test of what must hold on every database | `packages/core/test/conformance.ts` |

## Rules

| Rule | Enforced by |
| --- | --- |
| `packages/core` and `packages/client` use web APIs only: no `node:` imports, `Buffer` or `process` | lint |
| `packages/client` needs only `effect`, which the product installs, its share dialog needs nothing, and both packages can be installed and imported | `packages/cli/test/package.test.ts` |
| Import files with their `.ts` extension. No import cycles, floating promises or `any` | lint |
| SQL runs unchanged on SQLite and Postgres. Only `?` parameters, at most 100 for each statement | `conformance.ts`, on both in CI |
| What ends access carries `mustWin`, so that on Postgres nobody can keep it from succeeding by changing the same rows | `targets/node/test/postgres.test.ts` |
| On Postgres nothing outlives its transaction, and the login owns its database and nothing more | `targets/node/test/postgres.test.ts` |
| A new field of an operation is left out until its schema has it | the schemas in `packages/core/src/inputs.ts` |
| What agents did is stored without anything that somebody wrote | `Action` in `api.ts` |
| Every activity has a sentence on the page | the type of `sentence()` |
| Every address, page, button, export and command is in `catalogue.json` | `packages/core/test/catalogue.test.ts` |
| Who gets which products in Kit is what a short model says, for every combination | `packages/core/test/permitted.test.ts`, more of it at night |
| What somebody had begun with an account is over once the address is proved, and what is taken away is gone when we say so | `packages/core/test/taking-back.ts`, `packages/core/test/ending.ts` |
| Released migration steps never change, and a database of 0.2.3 opens | `packages/core/test/upgrade.ts` |
| At most 500 lines in a file. Longer ones only shrink | `../../scripts/standard.mjs`, `standard.json` |

## Judgment

Nothing fails when you skip these, so read them.

- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not
  change the check.
- Behaviour belongs in `packages/core`. If a fix is only needed on one database, the port is leaking.
- A server and its projects are upgraded apart. A new field of the API is optional for the reader.
- What servers have stored keeps working. Append a migration step, never edit one that was released.
- Decide inside the transaction. A check before it is only there to give a good reason.
- What changes an organization and its activity entry (`logged`) go in the same batch.
- Principals are never reused, and nothing resolves an email address to a stranger's account.
- Expected failures are tagged errors with a message that says what to do next. `promises.ts` makes the `AccessError` of
  them that others know. A function names in its type the services that it touches, so keep those few.
- Never log or store: tokens, secrets, passwords, or what somebody typed.
- Comments say why, not what. No dead code, no speculative options.
- Releases are plain numbers. `package.json` here and all packages have the same one.
- Other products import the client by name, from its `dist`. What they call stays as it is. After a change of it, run
  `pnpm build` before you check a product that uses it.

Commands, in this folder: `pnpm check`, or its parts `pnpm standard`, `pnpm lint` and `pnpm test`.
`pnpm format` fixes what it can, `pnpm dev` starts the server. The tests read the client from `dist`, so `pnpm test` builds
first. After a change of SQL also run `pnpm test:containers`, which starts its own Postgres in Docker.
