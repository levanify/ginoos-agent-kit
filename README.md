<h1><img alt="" src=".github/images/miso-agent-stack.svg" width="34"> Miso Agent Stack</h1>

Miso Agent Stack is one MCP address for the work people do with their agents: Office, Sites, Tables, Whiteboard, Video,
Brain, Memory, Kanban, CRM, and products of your own.

Someone connects Claude, ChatGPT or Codex to it once. They then have every product that their organization turned on,
also those it adds later. They can open the same workbook, video, board or site from each app, and see what changed.
Files, history and permissions stay in each product. Conversations stay with the chat app.

The tests run the real products and their panels in Chrome. The panels have not been checked in the desktop apps of
Claude, Codex or ChatGPT yet: see the [checklist](docs/pilot.md#desktop-acceptance-check).

## Start

- **Set it up** with the products that you want: give the [guide for agents](apps/demo/SETUP.md) to yours, or
  [do it yourself](docs/installation.md). You can add products later, and take each of them alone.
- **Try it** with data that is gone afterwards: [the demo](apps/demo) has a chat and all products, and
  `DEMO_PRODUCTS=tables,kanban` starts only those.
- **Connect a product of your own**: [what Kit asks of it](docs/product-contract.md).
- **Read** the [documentation](https://levanify.github.io/miso-agent-stack/).

## What is here

| Folder | What it holds |
| --- | --- |
| The top | **Kit**: the one address in front of all products of Miso Agent Stack |
| [`products/`](products) | One folder for each product. Each works alone, and has a version and releases of its own |
| [`packages/`](packages) | Code that the products share: [the contract with Kit](packages/product), [the database](docs/database.md), [the controls of editors](packages/controls) and [the test kit](packages/testing) |
| [`apps/`](apps) | What puts products together: [the demo](apps/demo) with the setup program, and [the documentation](apps/docs) |
| `scripts/`, `tests/`, `pilot/` | The checks and releases of everything, the tests of Kit, and tests of Kit with the real products |

| Product | For |
| --- | --- |
| [Access](products/access) | People, organizations, sign-in, and which agent may use what. Kit needs it |
| [Office](products/office) | Spreadsheets, documents, slides and PDF files |
| [Tables](products/tables) | Records, views, forms and workflows |
| [Whiteboard](products/whiteboard) | Boards to draw on together |
| [Sites](products/sites) | Small websites with their own data |
| [Video](products/video) | A video timeline that people and agents edit and review |
| [Brain](products/brain) | What a team knows, with sources |
| [Memory](products/memory) | What agents should remember about one person |
| [Kanban](products/kanban) | Projects and tasks |
| [CRM](products/crm) | People, companies, deals and follow-ups |
| [Mail](products/mail) | Gmail and Outlook in one inbox. It is not part of Kit, because of Google's rules |
| [Harness](products/harness) | Chats with Claude, GPT and Gemini that can use the others |
| [Doc Parser](products/doc-parser) | Text out of PDFs, scans and Office files |
| [Template](products/template) | The start of a new product |

## How it works

```text
Claude, ChatGPT, Codex ──► Kit ──► Office, Tables, CRM, …
                            │              │
                            └─► Agent Access ◄─┘
```

For each call Kit asks Agent Access which products this connection may use now. The answer has a pass for each, good for
one product and one minute. The product checks that pass with Agent Access itself, and then its own permissions. So
removing a connection or a product works at once.

Kit keeps no list of products and stores nothing. Each product says [what its tools need](docs/product-contract.md), and
its own checks make sure that it stays compatible, so products are released on their own.

## Work on it

With Node 26 and pnpm (`npm install --global pnpm@10.34.11`), for one product:

```sh
scripts/install.sh products/tables   # only what Tables needs. `pnpm install` takes everything
cd products/tables
pnpm check
```

[AGENTS.md](AGENTS.md) is the guide, for people too, and each product has one of its own.

The licence is [Apache-2.0](LICENSE).
