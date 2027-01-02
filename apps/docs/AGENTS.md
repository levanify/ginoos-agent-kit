# Miso Agent Stack documentation

[The guide at the top](../../AGENTS.md) holds here too: installing, checks, commits, releases, and when to stop and ask.

The website about Miso Agent Stack, for people who use it and for their agents. It says what is true now, in plain words.

```sh
pnpm dev                            # look at a page while you write
pnpm check                          # the same as in CI
```

`pnpm check` runs the standard, lint and format, types, the build of the site, and the tests. The tests read the built site.

## Where things go

| Change | Place |
| --- | --- |
| Start with the demo or an agent | `start/` |
| How the parts work together | `integrate/` |
| Databases, files, backups, and how to go back | `integrate/data.md`. Other pages link to it and do not repeat it. The order of an upgrade is in `project/releases.md` |
| One SDK: what it is for, its limits, links to its documents | `sdks/<id>.md`. How to use it in detail belongs in the folder of the SDK |
| The version of an SDK | `versions.json`, by `pnpm versions`. In a page write `%tables%` for the version of Tables, `%tables-release%` for the address of that release, and `%tables-files%/…` for a file that it attaches |
| The address of this site | `.vitepress/site.ts`. A test finds every place that links to another one |
| The film on the first page | `.vitepress/theme/film.ts`. Git does not keep the film: `pnpm film` fetches it |
| Publishing | `../../.github/workflows/docs.yml`, the one workflow of a single part, because it needs rights that no script has |
| A new SDK | `versions.json`, its name in `.vitepress/sdks.ts`, `sdks/<id>.md`, a line in `sdks/index.md`, `start/choose.md`, `reference/settings.md` and `project/releases.md`, a sign in `Home.vue` |
| The numbers on the page of benchmarks | `pnpm versions` writes `project/benchmarks.table.md` from the releases. The words around it are in `project/benchmarks.md` |
| What agents get: `llms.txt`, and every page as Markdown | `.vitepress/for-agents.ts`. It follows the menu in `.vitepress/config.ts` |
| A page that moves | `MOVED` in `.vitepress/config.ts`, so that old links still work |
| Code that readers copy whole | `examples/app/` |
| A check that needs other websites or releases | `tests/nightly/`. It runs at night as `test:nightly` |

The code has a kind, and the linter knows what each may use:

<!-- map: made from standard.json by `node ../../scripts/standard.mjs --write` -->

| Kind | Where | What it is | May import |
| --- | --- | --- | --- |
| data | `.vitepress/site.ts`, `.vitepress/theme/film.ts` | schemas, IDs and errors | data |
| pages | `.vitepress/theme/` | what runs in a browser | pages, client, rules, data |

What each file holds stands in `map` of `standard.json`.

<!-- /map -->

## After releases

1. `pnpm versions` reads the latest release of everything, here and in the old repositories, and writes `versions.json`.
2. `pnpm check`, and `pnpm links` to ask every other website.

## Rules

| Rule | Enforced by |
| --- | --- |
| A link inside the site leads to a page and a part that is there | `tests/links.test.ts` |
| A link to a file or heading of a product is right | `tests/links.test.ts`. A pull request that changes a Markdown file anywhere runs it |
| Everybody links to the address where this site is | `tests/links.test.ts` |
| A link to another website works | `pnpm links`, at night |
| Samples in TypeScript compile, in JSON can be read, and for a terminal have right syntax | `tests/samples.test.ts` |
| The reference, the versions and the benchmarks are those of the latest releases | At night |
| Every page of the menu is there as Markdown for agents, with whole addresses | `tests/agents.test.ts` |
| A setting on the page of settings is one that the product reads | `tests/settings.test.ts` |
| The example app does what its page says | `tests/example.test.ts`, types |

These need judgment:

- Short sentences and ordinary words. Say what a reader can do, not how it was built.
- Do not claim what nobody tried. Say so on the page.
