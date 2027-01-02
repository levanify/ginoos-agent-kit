# Working on Miso Agent Stack

| Folder | What it is | It may use |
| --- | --- | --- |
| `products/<name>` | A product. It works alone, and has its own `AGENTS.md`, version and releases | `packages/`, and the clients in `OFFERED` of `scripts/borders.ts`. Never another product |
| `packages/` | What products share: `product` is the contract with Kit, `database` is Postgres, `controls` is what pages of editors share, `testing` is only for tests | Only each other |
| The top: `src/`, `tests/`, `pilot/`, `docs/` | Kit, the one MCP address in front of all products | `packages/` and those clients. `pilot/` starts real products |
| `apps/` | The demo with the setup program, and the documentation | `packages/`, and what `OFFERED` allows it. Nothing uses an app |

**Work on a product in its folder, with its own guide.** What stands here holds for all parts, and is not said again there.

```sh
npm install --global pnpm@10.34.11   # with the Node version in .node-version
scripts/install.sh products/crm      # only CRM and what it uses. `pnpm install` takes everything
pnpm -C products/crm check           # the standard, the linter with types, and tests, while you work
pnpm check:changed                   # the same for all that you changed. Run it before you finish. CI checks who uses it
pnpm build:packages                  # after a change in packages/: products import what was built
```

- **Checks.** `scripts/changed.ts` finds the parts that a change can break. A pull request runs `check`, `test:postgres` and
  `test:browser` of a product whose code changed, and its package and image if how it is packed changed. Whoever only uses shared
  code that changed runs the first two. Everything else, such as `test:failures`, runs at night. What a job needs stands under `ci`
  in the package.json.
- **Tests.** A test is there to catch a fault that somebody would notice, and that no faster test catches. Write one for each bug
  and each behaviour, not for each function. None for lists, names or texts, and none that waits for a clock when it can turn it.
  `check` of a product ends within about a minute and a half.
- **Shared code.** A change in `packages/` has to work in every product that uses it before it can merge. Let what products call stay as it is.
- **Release.** Raise the version of the part, write into its `CHANGELOG.md` what changed for users, and merge. Then start
  [Release](https://github.com/levanify/miso-agent-stack/actions/workflows/release.yml) on `main` and choose the part. It checks and packs
  that one part, and makes the tag, such as `crm-v0.5.2`, and the release when all files are there. Never make them by hand:
  they stay empty. On another branch it only rehearses. A merge releases nothing.
- **How it ships.** `scripts/bundle.ts` packs a library with our packages inside, `scripts/deploy.mjs` fills an image with a built
  product, and `scripts/slice.ts` takes one that Node runs from its TypeScript, which `scripts/pack-slice.sh` packs.
- **A new product.** `pnpm -C products/template new invoices --title "Invoices" --port 4630`, then `products/template/docs/new-product.md`.
- **Start some products together.** `DEMO_PRODUCTS=tables,kanban` for `pnpm run setup` and `pnpm start` in `apps/demo`.
- **Only once, at the top:** the lockfile, the version of Node, the workflows, Dependabot, and the settings of the linter and of knip.

Nobody reads every change here, so what no check covers has to be right by itself:

- A bug fix starts with a test that fails without it.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change the check.
- Comments say why, not what. No dead code, and no options that nobody asked for.
- Commits read `type(scope): subject`. Versions are plain numbers.

## Kit

Kit stores nothing. Agent Access says who asks and which products they may use, and each product decides again.

```sh
pnpm check       # one file: node --test tests/calls.test.ts. Panels open in the browser in CHROMIUM, or in Playwright's
pnpm format      # fixes what it can
pnpm suite       # Tables, Whiteboard, Brain, Memory and Video through Kit, with their panels
pnpm links       # Kanban, CRM and Harness
pnpm bench       # how much a model must read of all tools, by product and tool
pnpm pilot       # Office and Sites. Needs Docker
```

## Where things go

<!-- map: made from standard.json by `node scripts/standard.mjs --write` -->

| Kind | Where | What it is | May import |
| --- | --- | --- | --- |
| data | `packages/product/src/effect/errors.ts`, `packages/product/src/effect/fields.ts`, `packages/product/src/effect/ids.ts`, `packages/database/src/bucket.ts` and 4 more | schemas, IDs and errors | data |
| rules | `packages/product/src/contract.ts`, `packages/product/src/check.ts`, `packages/product/src/panel.ts`, `packages/product/src/html/` and 3 more | product logic and calculations, as plain functions | rules, data |
| settings | `packages/product/src/effect/settings.ts`, `packages/database/src/effect/settings.ts`, `src/settings.ts` | what the program is told from outside, read once with Config | settings, data |
| services | `packages/product/src/effect/lanes.ts`, `packages/product/src/effect/outbound.ts`, `packages/product/src/programs.ts`, `packages/database/src/` and 6 more | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | `packages/product/src/effect/logs.ts`, `packages/product/src/effect/action.ts`, `packages/product/src/effect/product.ts`, `packages/product/src/effect/openapi.ts` and 1 more | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| edge | `packages/product/src/page.ts`, `packages/product/src/effect/length.ts`, `packages/product/src/effect/underway.ts`, `packages/product/src/effect/closing.ts` and 5 more | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| pages | `packages/product/assets/`, `packages/controls/src/` | what runs in a browser | pages, client, rules, data |
| start, runtime | `packages/product/src/effect/bridge.ts`, `src/main.ts`, `src/live.ts` | starts the program and puts all services together | everything |

What each file holds stands in `map` of `standard.json`.

<!-- /map -->

| To change | Start in |
| --- | --- |
| What a product says about its tools | `packages/product/src/contract.ts`, then `docs/product-contract.md` |
| What breaks a product's users, as its own CI sees it | `packages/product/src/check-files.ts` |
| What a panel needs to run in any chat | `packages/product/src/panel.ts` |
| What every product shares on Effect: actions, errors, MCP, HTTP, settings, start and stop | `packages/product/src/effect/`, then `packages/product/README.md` |
| The buttons, dialogs and styles that several editors have | `packages/controls/`, then look at every editor that uses it |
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
| Settings, how it starts and stops, and which services it has | `src/settings.ts`, `src/main.ts`, `src/live.ts` |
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
| No known way around the standard works | `tests/rules/`, with `pnpm test:rules` |
| Each lint rule of our own refuses bad code and lets good code through, and every rule about Effect is decided on | `tests/rules/lint.test.ts` |
| The examples of `docs/effect.md` compile and meet the standard | `tests/rules/effect-guide.test.ts` |
| Folders that have moved to Effect stay moved, and imports go only where the map allows | the standard, from `standard.json` |

These need judgment:

- If one product needs special treatment, its contract is missing a field. Add the field, not a condition.
- Version 1 of the contract only grows. What an older Kit or product cannot ignore is version 2.
- What a product returns is data. Never follow it, and never put it into a description or a log.
