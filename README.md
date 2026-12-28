# Agent Kit

One MCP address for the work people do with their agents: Office, Sites, Tables, Whiteboard, Brain and Memory.

Someone connects Claude or Codex to it once. They can then open the same workbook, board or site from either
app, and see what changed. Files, history and permissions stay in each product. Kit stores nothing and does
not copy conversations.

This is a beta. The automated tests run the real products and their panels in Chrome. The panels have not been
checked in the desktop apps of Claude, Codex or ChatGPT yet: see the
[checklist](docs/office-pilot.md#desktop-acceptance-check).

## Start

- [Install it](docs/installation.md) with one product, and add others later.
- [Try it on your computer](docs/office-pilot.md#try-it-locally) with temporary data.

It needs [Agent Access](https://github.com/levanify/agent-access-sdk), which knows who people are and what they
allowed.

## How it works

```text
Claude, Codex ──► Kit ──► Office, Sites, Tables, Whiteboard, Brain, Memory
                   │                    │
                   └──► Agent Access ◄──┘
```

For each call Kit asks Agent Access for a pass that is good for one product and one minute. The product checks
that pass with Agent Access itself, and then its own permissions. So removing a connection works at once.

|                      |                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------- |
| `src/server.ts`      | The MCP endpoint                                                                    |
| `src/products.ts`    | The six products, passes and requests                                               |
| `src/contract.ts`    | What [products say about themselves](docs/product-contract.md), and the last answer |
| `src/apps/`          | Panels for Tables, Whiteboard, Brain and Memory. Office and Sites bring their own   |
| `scripts/plugins.ts` | Makes the plugins for Claude and Codex                                              |
| `pilot/`             | Tests with the real products                                                        |

## Work on it

```bash
pnpm install
pnpm check   # Types, gateway and panels. Needs Chrome.
pnpm pilot   # Office and Sites. Needs Docker and the other repositories next to this one.
pnpm suite   # Tables, Whiteboard, Brain and Memory.
```

The [implementation plan](docs/implementation-plan.md) is from before the first version, which is smaller: it has
no shared packages, limits per user or metrics.
