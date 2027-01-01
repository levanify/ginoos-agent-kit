# Working in this repository

Read `docs/design.md` for the reasons, and `docs/extending.md` before you add a harness, a key, a setting or a database.
`packages/core/src/contracts.ts` and `ports.ts` say what the types are and mean. Do not make a second version of a type from there.

## Commands

| Command                   | What it does                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm check`              | Decides whether a change is done: the standard, lint and format, types, tests. CI runs the same |
| `pnpm vitest run <file>`  | One test file, while you work                                                                   |
| `pnpm bench`              | After a change to the handoff: what does the next model still know? No model is called          |
| `pnpm format`             | Formats                                                                                         |
| `pnpm test:sandbox`       | Builds the image and runs the real harness programs in Docker                                   |
| `pnpm start`, `pnpm chat` | The server, and the example chat in front of it                                                 |
| `pnpm test:image`         | Builds the server as an image and starts it. Never publish it: it has Claude Code in it         |
| `pnpm test:package`       | Makes the files of a release, installs them and starts the server once                          |

On a Mac, the tests leave out the labs' own programs, because those may open the user's keychain. Run them with
`pnpm test:sandbox`. Set `HARNESS_TEST_KEYCHAIN=1` to run them outside Docker only when the person whose keychain it is has said so.
The tests of the server use a Postgres that is built in. With `TEST_DATABASE_URL=postgres://...` they use a server, where calls
really run at the same moment, so do that after a change to `store.ts` or `vault.ts`. CI does both: `pnpm test:postgres`.

The browser tests use Google Chrome, or the browser that `CHROMIUM` names. `RANDOM_RUNS=50` tries 50 times as many random cases.
At night CI runs `nightly:random`, with many more of them, and `nightly:sandbox`: what depends on the moment, such as stopping a
program as it starts, fails only now and then, so that one runs five times.

## Where things go

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Kind | Where | What it is | May import |
| --- | --- | --- | --- |
| data | `packages/core/src/contracts.ts`, `packages/core/src/errors.ts`, `packages/core/src/api.ts`, `packages/core/src/ports.ts` and 5 more | schemas, IDs and errors | data |
| rules | `packages/core/src/events.ts`, `packages/core/src/view.ts`, `packages/core/src/models.ts`, `packages/core/src/policy.ts` and 3 more | product logic and calculations, as plain functions | rules, data |
| settings | `packages/harnesses/src/settings.ts`, `packages/server/src/settings.ts` | what the program is told from outside, read once with Config | settings, data |
| services | `packages/core/src/`, `packages/harnesses/src/`, `packages/server/src/` | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | `packages/server/src/asking.ts`, `packages/server/src/endpoints.ts` | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | `packages/server/src/app.ts` | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| client | `packages/client/src/calls.ts`, `packages/client/src/requests.ts` | what other programs import to call the product | client, rules, data |
| pages | `packages/client/src/` | what runs in a browser | pages, client, rules, data |
| start, runtime | `packages/core/src/promises.ts`, `packages/harnesses/src/promises.ts`, `packages/harnesses/src/sandbox/worker.ts`, `packages/server/src/live.ts` and 2 more | starts the program and puts all services together | everything |

What each file holds stands in `map` of `standard.json`.

<!-- /map -->

| You change                                | It goes in                                         | Prove it in                                                  |
| ----------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------ |
| A type that others see                    | `packages/core/src/contracts.ts`, `api.ts`         | the compiler lists who has to decide                         |
| How a turn behaves                        | `engine.ts`, `run.ts`, `turn.ts` in `core/src`     | `packages/core/test/rules.test.ts`, `random.test.ts`         |
| Whether a tool call needs an answer       | `packages/core/src/policy.ts`                      | `packages/core/test/approvals.test.ts`                       |
| What the next harness is told             | `packages/core/src/handoff.ts`                     | `packages/core/test/handoff.test.ts`                         |
| What one lab's program says or does wrong | its adapter and `*-protocol.ts` in `harnesses/src` | `packages/harnesses/test/conformance.ts`                     |
| What may leave through the gateway        | `packages/harnesses/src/gateway.ts`                | `packages/harnesses/test/gateway.test.ts`                    |
| The sandbox                               | `packages/harnesses/src/sandbox/`, `sandbox/`      | `packages/harnesses/test/sandbox/`                           |
| An endpoint                               | `packages/server/src/app.ts`, `actions.ts`         | an example in `packages/server/test/endpoints.test.ts`       |
| Who may open what                         | `packages/server/src/people.ts`                    | `packages/server/test/endpoints.test.ts`, `people.test.ts`   |
| Agent Kit and other products              | `packages/server/src/products.ts`                  | `packages/server/test/products.test.ts`                      |
| The database                              | a new step in `packages/server/src/database.ts`    | `packages/server/test/store.test.ts`, `store-contract.ts`    |
| A setting of the server                   | `packages/server/src/main.ts`, `.env.example`      | `packages/server/test/main.test.ts`                          |
| The browser client and its hooks          | `packages/client/src/`                             | `packages/server/test/client.test.ts`, `examples/chat/test/` |

Every endpoint, exported function and command is in `catalogue.json`.

## Rules

| Rule                                                                                              | Enforced by                                             |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `core` uses no other package of ours, `client` and `harnesses` only `core`, `server` not `client` | lint: `no-restricted-imports`                           |
| `core` and `client` use web APIs only                                                             | lint: `no-nodejs-modules`                               |
| Only `turn.ts` asks the policy. Only `process.ts` and `docker.ts` start programs                  | lint: `no-restricted-imports`                           |
| Only `store.ts` writes conversations, and only `vault.ts` secrets                                 | lint: `no-restricted-imports` on `@agent-kit/database`  |
| What is written because of what was read has a lock. Nothing else is waited for inside            | `store-contract.ts`, `store.test.ts` with calls at once |
| Settings come from the environment in `main.ts` only                                              | lint: `effecttsgo/process-env`                          |
| No `any`, no lost promise, no import cycle, no forgotten case                                     | lint, and `../../scripts/standard.mjs --prove`          |
| A tool runs only when the policy or the user allows it                                            | `approvals.test.ts`, `random.test.ts`, `conformance.ts` |
| Whoever may not open something gets the same answer as when it is not there                       | `endpoints.test.ts`                                     |
| A conversation reaches a product only while that works for its organization                       | `products.test.ts`                                      |
| Agent Access hears of every call of an agent, with ids and no text                                | `endpoints.test.ts`                                     |
| No real key reaches a harness, its files or a reply                                               | `conformance.ts`, `gateway.test.ts`, `server.test.ts`   |
| A released step of the database never changes                                                     | `store.test.ts` with their hashes                       |
| Every endpoint, exported function and command is in the catalogue                                 | `repository.test.ts` with `catalogue.json`              |
| One version everywhere, with an entry in `CHANGELOG.md`                                           | `repository.test.ts`                                    |

## Judgment

- Behaviour belongs in the engine. An adapter only translates. If two adapters need the same code to act alike, it is in the wrong place.
- Test an adapter against the real program and a scripted model, not against a fake of the program. No test calls a real model by itself.
- Read what a program sends with the schemas in its `*-protocol.ts`, never with a cast.
- No real key or MCP header may reach a harness, a log, an event or an error message.
- Harness versions are pinned, except `agy`. Read `docs/research/` before you raise one, and run everything again.
- An expected failure is a typed error of `packages/core/src/errors.ts` whose message says what to do next. Programs with promises get it as a `HarnessError`.
- Trust our own types. Check data where it enters: HTTP, the output of a program, a sandbox.
- Comments say why, not what. No dead code, and no options that nobody asked for.
- For a bug, commit the test that fails first, then the fix.
- Releases are plain numbers. The tag `harness-v0.6.0` releases Harness alone, as files. Never let a release make or attach an image.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the check.
