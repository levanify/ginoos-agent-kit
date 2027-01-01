# Working on Doc Parser

Read `docs/design.md` first, and before changing how the service is run also `docs/self-hosting.md`. Then make the
change, and run `pnpm check` until it passes. It is what CI runs, and it decides whether a change is done. Nobody reads
every change, so what it does not check has to be right by itself.

We run [Docling](https://docling.ai) as it is. This folder holds a client for products, and the settings of the
service. It has no server, no sign-in and no MCP tools of its own.

## Where things go

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Path | Kind | Holds |
| --- | --- | --- |
| `packages/client/src/index.ts` | runtime | What products call with promises. It only translates. |
| `packages/client/src/effect.ts` | index | What products on Effect import. |
| `packages/client/src/service.ts` | services | The parser as a service, with its queue and its deadline. |
| `packages/client/src/requests.ts` | services | Requests to Docling, with retries and pauses. |
| `packages/client/src/answers.ts` | rules | What an answer or a status of Docling means. |
| `packages/client/src/settings.ts` | rules | The options of a product, their defaults and limits. |
| `packages/client/src/endings.ts` | rules | Which files are worth sending, and which have pages. |
| `packages/client/src/failures.ts` | data | The kinds of failure, with their status and advice. |
| `packages/client/test/` | tests | Tests of the client, and the stand-in for the service. |
| `scripts/` | script | What a release attaches, and the test with the real service. |

| Kind | What it is | May import |
| --- | --- | --- |
| runtime | the one bridge between promises and Effect, and the public functions with promises | everything |
| index | what a package shows to others: only export lines | what it shows |
| services | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| rules | product logic and calculations, as plain functions | rules, data |
| data | schemas, IDs and errors | data |
| tests | tests, and what only they use | everything |
| script | tools for the people and agents who work here | everything |

<!-- /map -->

| What you change | Where |
| --- | --- |
| Which files are worth sending, and which have pages | `endings.ts`, and an example in `live.test.ts` |
| Limits, versions and networks of the service | `compose.yaml` and `deploy/kubernetes/`, always both |
| A test of what a product gets | `packages/client/test/client.test.ts`, over HTTP with `stand-in.ts` |
| A test of the words, requests and pauses | `words.test.ts` |
| A test of the Effect entry | `effect.test.ts`, with `TestClock` |
| A test of what the service may answer, or of time | `answers.test.ts` and `queue.test.ts`, with a clock that the test moves |
| A file that could harm the service | `packages/client/test/hostile.ts`, one entry for each |
| A small file of some kind for a test | a builder in `packages/client/test/documents.ts` |

## Rules

| Rule | Enforced by |
| --- | --- |
| `packages/client` uses web APIs only: no `node:` imports, `Buffer` or `process` | lint, and `types: []` in its build |
| The package needs `effect` in one exact version, and nothing else | `test/package.test.ts` |
| Everything that a product can call is in `catalogue.json` with its tests | `catalogue.test.ts`, `../../scripts/standard.mjs` |
| Parsing ends in time with a result or one of the three refusals, whatever the service says | `answers.test.ts` |
| Compose and Kubernetes have the same versions, limits and rights. Images have exact versions | `test/deploy.test.ts` |
| A worker reaches the queue and nothing else | `test/deploy.test.ts` |
| Every ending that the client reads has an example that the real service reads | the type of `EXAMPLES` in `live.test.ts`, CI |
| Hostile and damaged files end as `hostile.ts` says, and the next file is read | `live.test.ts`, CI, more at night |
| Import files with their `.ts` extension. No import cycles, floating promises or `any` | lint |
| At most 500 lines in a file | `../../scripts/standard.mjs` |

## Judgment

Nothing fails when you skip these, so read them.

- An error says whose fault it is: `unreadable` the file's, `unavailable` the service's, `refused` the settings'. A caller
  throws a file away on the first and keeps it on the others, so a wrong code loses documents.
- A new failure of the service gets one of the three kinds, or stays inside like `FileLost` and `NoAnswer`.
- Nothing of Docling shows in what the client exports. Its names may change, ours may not.
- Files are untrusted, and so is what a worker answers. Do not open a way out of a worker.
- When you raise a version, read its release notes and let CI run the real service.
- A number in the docs was measured, and the docs say on what.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change
  the check.
- Comments say why, not what. No dead code, no speculative options.
- Releases are plain numbers. `package.json` and `packages/client/package.json` have the same one. Say in `CHANGELOG.md` what
  changes for users.
- Products import the client from `dist`. After a change of it, run `pnpm build` before you check a product that uses it.

Commands, in this folder: `pnpm check`, or its parts `pnpm standard`, `pnpm lint`, `pnpm typecheck` and `pnpm test`. `pnpm format` fixes
what it can. `RUNS=5000 pnpm test` tries more random cases. `pnpm test:service` lets a real service read
real files: the one at `DOC_PARSER_URL`, with `DOC_PARSER_KEY`, or else one that it starts in Docker and removes again.
