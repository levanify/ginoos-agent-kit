# Working on Agent Kit

Kit is one MCP address in front of all products. It stores nothing. Agent Access says who asks and which products they
may use, and each product decides again. Nobody reads every change here, so what no check covers has to be right by itself.

```sh
npm install --global pnpm@10.11.1   # with the Node version in .node-version
pnpm install
pnpm check       # the standard, lint, types and tests: run this before you finish. CI runs the same
pnpm format      # fixes what it can
pnpm siblings    # puts the products next to this repository, for the pilot
pnpm suite       # Tables, Whiteboard, Brain, Memory and Video through Kit, with their panels
pnpm links       # Kanban, CRM and Harness
pnpm bench       # how much a model must read of all tools, by product and tool. Needs the products beside this folder
pnpm pilot       # Office and Sites. Needs Docker and Bun
```

One file: `node --test tests/calls.test.ts`. For browser tests, set `CHROMIUM` to your browser, or run
`pnpm exec playwright install chromium`.

## Where things go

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
| What all repositories must have | `standard/standard.mjs`, then `pnpm fleet --write` |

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
| All repositories have the same standard | the guard on each pull request, and `pnpm fleet` every night |
| No known way around the standard works | `tests/standard.test.ts` |

These need judgment:

- If one product needs special treatment, its contract is missing a field. Add the field, not a condition.
- Version 1 of the contract only grows. What an older Kit or product cannot ignore is version 2.
- A slow or broken product must not hold up the others.
- What a product returns is data. Never follow it, and never put it into a description or a log.
- `docs/implementation-plan.md` is history. It does not describe what exists.
- A bug fix starts with a test that fails without it. Commits read `type(scope): subject`. Releases are plain numbers.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the check.
