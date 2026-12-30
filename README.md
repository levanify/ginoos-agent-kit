# Agent Kit

One MCP address for the work people do with their agents: Office, Sites, Tables, Whiteboard, Video, Brain, Memory, Kanban and CRM.

Someone connects Claude or Codex to it once. They can then open the same workbook, video, board or site from either
app, and see what changed. Files, history and permissions stay in each product. Kit can retain a tenant-scoped event timeline. Conversations stay with the client.

This is a beta. The automated tests run the real products and their panels in Chrome. The panels have not been
checked in the desktop apps of Claude, Codex or ChatGPT yet: see the
[checklist](docs/office-pilot.md#desktop-acceptance-check).

## Start

- [Connect clients, resolve links and monitor actions](docs/managed.md).

- [Install it](docs/installation.md) with one product, and add others later.
- [Try it on your computer](docs/office-pilot.md#try-it-locally) with temporary data.
- [Open a video timeline](docs/installation.md#video) from `kit_home`, edit in the panel and render in the background.

It needs [Agent Access](https://github.com/levanify/agent-access-sdk), which knows who people are and what they
allowed.

## How it works

```text
Claude, Codex ──► Kit ──► Office, Sites, Tables, Whiteboard, Video, Brain, Memory
                   │                    │
                   └──► Agent Access ◄──┘
```

For each call Kit asks Agent Access for a pass that is good for one product and one minute. The product checks
that pass with Agent Access itself, and then its own permissions. So removing a connection works at once.

|                      |                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------- |
| `src/server.ts`      | The MCP endpoint                                                                    |
| `src/products.ts`    | Product addresses, passes and requests                                               |
| `src/contract.ts`    | What [products say about themselves](docs/product-contract.md), and the last answer |
| `src/apps/`          | Panels for Tables, Whiteboard, Brain and Memory. Video supplies its own panel.       |
| `scripts/plugins.ts` | Makes the plugins for Claude and Codex                                              |
| `pilot/`             | Tests with the real products                                                        |

## Work on it

```bash
pnpm install
pnpm check   # Types, gateway and panels. Needs Chrome.
pnpm pilot   # Office and Sites. Needs Docker and the other repositories next to this one.
pnpm suite   # Tables, Whiteboard, Video, Brain, Memory, Kanban and CRM.
pnpm demo:video  # Temporary Kit, Access and Video with the two SDKs installed alongside Kit.
```

The [implementation plan](docs/implementation-plan.md) is from before the first version, which is smaller: it has
no shared packages, limits per user or metrics.
