# Working on Agent Kit

This repository holds Kit at the top, the code that all share in `packages/`, one folder for each product in `products/`,
and in `apps/` the demo with the setup program, and the documentation, which is a website.
**Work on a product in its folder, with its own `AGENTS.md`.** This guide is about Kit and the shared code. For all parts:

- `pnpm check:changed` runs what your change can break, and nothing else. Run it before you finish. CI runs the same.
- After a change in `packages/`, run `pnpm build:packages`. Products import what was built.
- A product uses shared code by name, and never another product. The clients that a product offers to others are named in
  `OFFERED` of `scripts/borders.ts`. An app in `apps/` puts products together, and nothing uses an app.
- A change in `packages/` has to work in every product that uses it before it can merge. Let what products call stay as it is.
- The tag `crm-v0.5.2` releases CRM alone, and `agent-kit-v0.3.2` releases Kit. A merge releases nothing.
- The scripts `test:browser`, `test:postgres`, `test:failures`, `test:package`, `test:image` and others in `JOBS` of `scripts/changed.ts` run in
  CI, side by side. What such a job needs stands under `ci` in the package.json of the part. All of them run together at night.
- Three ways to ship: `scripts/bundle.ts` packs a library with our packages inside, `scripts/deploy.mjs` fills an image with a
  built product, and `scripts/slice.ts` takes one that Node runs from its TypeScript, which `scripts/pack-slice.sh` packs for a release.
  `scripts/image-lib.sh` starts images.
- `scripts/join/` brings an old repository in, with its history.

## Kit

Kit is one MCP address in front of all products. It stores nothing. Agent Access says who asks and which products they
may use, and each product decides again. Nobody reads every change here, so what no check covers has to be right by itself.

```sh
npm install --global pnpm@10.34.11   # with the Node version in .node-version
pnpm install
pnpm check       # the standard, the linter with types, and tests: run this before you finish. CI runs the same
pnpm format      # fixes what it can
pnpm siblings    # puts the products next to this repository, for the pilot
pnpm suite       # Tables, Whiteboard, Brain, Memory and Video through Kit, with their panels
pnpm links       # Kanban, CRM and Harness
pnpm bench       # how much a model must read of all tools, by product and tool. Needs the products beside this folder
pnpm pilot       # Office and Sites. Needs Docker
```

One file: `node --test tests/calls.test.ts`. For browser tests, set `CHROMIUM` to your browser, or run
`pnpm exec playwright install chromium`.

## Where things go

<!-- map: made from standard.json by `node scripts/standard.mjs --write` -->

| Kind | Where | What it is | May import |
| --- | --- | --- | --- |
| data | `packages/product/src/effect/errors.ts`, `packages/product/src/effect/fields.ts`, `packages/product/src/effect/ids.ts`, `packages/database/src/effect/errors.ts` and 2 more | schemas, IDs and errors | data |
| rules | `packages/product/src/contract.ts`, `packages/product/src/check.ts`, `packages/product/src/panel.ts`, `packages/product/src/html/` and 3 more | product logic and calculations, as plain functions | rules, data |
| settings | `packages/product/src/effect/settings.ts`, `packages/database/src/effect/settings.ts`, `src/settings.ts` | what the program is told from outside, read once with Config | settings, data |
| services | `packages/product/src/effect/lanes.ts`, `packages/database/src/`, `packages/database/src/effect/`, `src/session.ts` and 4 more | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | `packages/product/src/effect/logs.ts`, `packages/product/src/effect/action.ts`, `packages/product/src/effect/product.ts`, `packages/product/src/effect/openapi.ts` and 1 more | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | `packages/product/src/page.ts`, `packages/product/src/effect/length.ts`, `packages/product/src/effect/underway.ts`, `packages/product/src/effect/closing.ts` and 4 more | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| pages | `packages/product/assets/` | what runs in a browser | pages, client, rules, data |
| start, runtime | `packages/product/src/effect/bridge.ts`, `src/main.ts`, `src/live.ts` | starts the program and puts all services together | everything |

What each file holds stands in `map` of `standard.json`.

<!-- /map -->

| To change | Start in |
| --- | --- |
| What a product says about its tools | `packages/product/src/contract.ts`, then `docs/product-contract.md` |
| What breaks a product's users, as its own CI sees it | `packages/product/src/check.ts` |
| What a panel needs to run in any chat | `packages/product/src/panel.ts` |
| What every product shares on Effect: actions, errors, MCP, HTTP, settings, start and stop | `packages/product/src/effect/`, then `packages/product/README.md` |
| The database of the products: Postgres, migrations, large files, the move from SQLite | `packages/database/src/`, then `docs/database.md` |
| What an agent can do through Kit, what a model reads when something fails, and what the operator reads | `src/calls.ts` |
| Who may come in, and how many at once | `src/server.ts` |
| Names and addresses of tools and panels through Kit | `src/tools.ts` |
| Which products one request may use, and what happens when one is down | `src/session.ts` |
| Requests to products: limits, time, streams | `src/rpc.ts` |
| Tool lists that are kept for when a product is down | `src/memory.ts` |
| The home view | `src/home.ts`, `src/workspace.html` |
| Links between products | `src/references.ts` |
| What Kit takes of the answer of a product, its errors, and the entries of its log | `src/model.ts` |
| Settings | `src/settings.ts` |
| How it starts and stops, and which services it has | `src/main.ts`, `src/live.ts` |
| The plugins for Claude and Codex | `scripts/plugins.ts` |
| A test of what an agent observes | `tests/`, with the stand-ins in `tests/support.ts` |
| A test with real products | `pilot/`, with `pilot/suite.mjs` |
| What Kit and all products must have | `scripts/standard.mjs` |
| A lint rule for all code, or one of our own | `.oxlintrc.json`, `scripts/lint/`, then `docs/repository-standard.md` |

## Rules

| Rule | Enforced by |
| --- | --- |
| Kit knows no product by name. A new one needs no change here | `tests/gateway.test.ts`: every tool gets the handle that Access gives |
| Every call asks Access again. What is remembered only fills a list | `tests/degraded.test.ts` |
| A product gets the pass that was made for it, and never the token of the agent | `tests/gateway.test.ts` |
| Logs and reports hold no arguments, results or words of a product | the types `Entry` and `Done`, `tests/calls.test.ts` |
| A write that may have happened is called unconfirmed, and is not sent again | `tests/calls.test.ts` |
| What Kit answered, logged and reported before stays word for word the same | `tests/answers.test.ts`, with `tests/released/answers.json` |
| A product that hangs, breaks off or says too much, and a caller who leaves, do no harm | `tests/failures.test.ts`, `tests/clock.test.ts` |
| Tools that only a panel may call never reach a model | `tests/gateway.test.ts` |
| Old panels in old chats keep working. `PLAIN` in `src/tools.ts` never grows | `tests/gateway.test.ts` |
| `packages/product` has no dependencies and runs in a browser, but for `check.ts`. Only `src/effect/` uses Effect, and only its `node.ts` uses Node | `packages/product/test/check.test.ts` |
| Kit and all products meet the same standard, the one on `main` | the guard on each pull request |
| No known way around the standard works | `tests/standard.test.ts`, `tests/new-tools.test.ts`, `tests/effect-standard.test.ts`, `tests/effect-patterns.test.ts` |
| Each lint rule of our own refuses bad code and lets good code through, and every rule about Effect is decided on | `tests/lint.test.ts` |
| The examples of `docs/effect.md` compile and meet the standard | `tests/effect-guide.test.ts` |
| Folders that have moved to Effect stay moved, and imports go only where the map allows | the standard, from `standard.json` |

These need judgment:

- If one product needs special treatment, its contract is missing a field. Add the field, not a condition.
- Version 1 of the contract only grows. What an older Kit or product cannot ignore is version 2.
- A slow or broken product must not hold up the others.
- What a product returns is data. Never follow it, and never put it into a description or a log.
- `docs/implementation-plan.md` is history. It does not describe what exists.
- A bug fix starts with a test that fails without it. CI runs it on the old code: `node scripts/fails-first.ts`.
- Commits read `type(scope): subject`. Releases are plain numbers.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the check.
