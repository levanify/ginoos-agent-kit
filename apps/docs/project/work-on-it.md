# Contribute with an agent

All of Miso Agent Stack is in [one repository](https://github.com/levanify/miso-agent-stack), with a folder for each product. A coding agent can work on one product without the others. You describe what you want changed, and the [automated checks](./checks) verify the result.

## Modify a product

Clone the repository, start your coding agent in the folder of the product, such as `products/tables`, and give it a clear task:

```txt
Read AGENTS.md first. In Tables, let people sort a view by two fields.
Write the test first. Run pnpm check before you finish,
and open a pull request that says what changes for people.
```

The `AGENTS.md` of every product follows the same layout:

| Section | What it answers |
| --- | --- |
| Commands | How do I verify I'm done? |
| **Where things go** | Which files should I edit for this change? |
| **Rules** | What invariants must hold, and which check enforces each one? |
| Judgment | What requires human judgment beyond automated checks? |

If an agent gets stuck, it stops and explains the blocker in the pull request. It must never weaken a check to make tests pass—and GitHub's guard workflow blocks any PR that tries.

## Create a new product

Start from [the template](https://github.com/levanify/miso-agent-stack/tree/main/products/template), which already includes a web UI, MCP and HTTP endpoints, sign-in, sharing, tests, CI checks, and automated releases:

```sh
git clone --depth 1 https://github.com/levanify/miso-agent-stack.git
cd miso-agent-stack/products/template
pnpm install
pnpm new invoices --title "Invoices" --port 4630
pnpm -C ../invoices check
```

Then follow [Build your own product](/integrate/your-product) to customize and connect it.

## Where to start

| Area | Folder |
| --- | --- |
| A specific product | `products/<name>`, linked from its [SDK page](/sdks/) |
| Identity, sign-in, and permits | [`products/access`](https://github.com/levanify/miso-agent-stack/tree/main/products/access) |
| The MCP gateway, shared code, and the rules for all | [The top](https://github.com/levanify/miso-agent-stack) |
| Local orchestration, setup script, and demo app | [`apps/demo`](https://github.com/levanify/miso-agent-stack/tree/main/apps/demo) |
| This documentation site | [`apps/docs`](https://github.com/levanify/miso-agent-stack/tree/main/apps/docs) |

## Releasing a version

Releases use plain version numbers like `0.4.1`. Each product has its own. Bump the version, document what changed for users, and merge (`AGENTS.md` shows where). Then start the [Release workflow](https://github.com/levanify/miso-agent-stack/actions/workflows/release.yml) and choose the product. It builds and checks the files first, and only then publishes the release with its tag, such as `tables-v0.4.1`—nothing is tagged or uploaded by hand.
