# Agent Kit

One MCP address for the work people do with their agents: Office, Sites, Tables, Whiteboard, Video, Brain, Memory,
Kanban, CRM, and products of your own.

Someone connects Claude, ChatGPT or Codex to it once. They then have every product that their organization turned on,
also those it adds later. They can open the same workbook, video, board or site from each app, and see what changed.
Files, history and permissions stay in each product. Conversations stay with the chat app.

The tests run the real products and their panels in Chrome. The panels have not been checked in the desktop apps of
Claude, Codex or ChatGPT yet: see the [checklist](docs/pilot.md#desktop-acceptance-check).

## Start

- [Install it](docs/installation.md) with one product, and add others later.
- [Try it on your computer](docs/pilot.md#try-it-locally) with temporary data.
- [Connect a product of your own](docs/product-contract.md).

It needs [Agent Access](https://github.com/levanify/agent-access-sdk), which knows who people are, which products
exist, who may use them, and what agents did.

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
its own CI checks that it stays compatible, so products are released on their own.

## Work on it

Read [AGENTS.md](AGENTS.md). Every repository of Agent Kit follows [the same standard](docs/repository-standard.md).

The licence is [Apache-2.0](LICENSE). Office is [MIT](products/office/LICENSE).
