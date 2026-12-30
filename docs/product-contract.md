# What a product tells Kit

Kit keeps the product names and panel address prefixes in [its catalog](../src/products.ts). Everything else about them, it reads from the products themselves.

## Why

Kit used to keep its own copy of each product's tools, date fields and refusal words. When a product changed, Kit broke without any error. Two bugs in the home view came from that, and `sites_trash_site` was offered to connections that Sites would always refuse. Now the product owns these facts, and its own tests check them.

## The contract, version 1

A product adds `_meta.kit` to its normal MCP answers. Models do not see it, and clients other than Kit ignore it. No extra tool or address is needed.

### On a tool, in `tools/list`

| Field      | Meaning                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `v`        | Always `1`. Kit offers only tools that have this. A tool without it, or with a version Kit does not know, stays out.                     |
| `scope`    | `read`, `write` or `publish`: what a connection needs. If left out, a tool with `readOnlyHint` needs `read` and any other needs `write`. |
| `panel`    | `true` if the product's own panel calls the tool by its plain name. Kit then also offers that name, to panels only.                      |
| `requires` | Arguments that are optional in the product, but not through Kit.                                                                         |
| `home`     | `{ "search": "text" }` on the one tool that lists recent work. `search` names the argument that takes the words to look for.             |
| `start`    | The text of a button in the home view that calls this tool without arguments.                                                            |

A tool whose standard `ui.visibility` is `["app"]` is offered only by its plain name, to panels.

### On a result, in `tools/call`

| Field     | Meaning                                                                                                                                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `items`   | From the `home` tool: at most 30 pieces of work, latest change first, or best match first after a search.                                                                                                             |
| `refused` | `"request"` if something is wrong with the request itself, such as a stale revision. A panel may then keep what it shows. Without this, a panel takes an error as a sign that access may be gone, and empties itself. |

An item has `id`, `title`, `type`, and `open`, which is `{ "tool", "arguments" }` with the plain name of the tool. `at` (ISO time of the last change) and `place` are optional.

New fields can be added to version 1 if older readers can ignore them. Anything else is version 2.

## What Kit still decides

- Which products exist, their addresses, and that Memory is personal.
- Access. Marking a tool never grants anything: Agent Access limits every pass, and the product checks it again.
- The panels for Tables, Whiteboard, Brain and Memory, until these move into their products.

## When a product does not answer

Kit remembers the last tool list of each connection and uses it when the product is slow or down, so its tools stay in the chat.

- **Per connection, never shared.** Descriptions can hold details of one organization.
- **Access first.** The list is used only after Agent Access has agreed again, and only for what the connection may do now. If the product itself says no, nothing is shown.
- **In memory only**, for the 500 lists used last. A restart forgets them, and Kit still stores nothing.
- For a connection that Kit has not seen before, the description of `kit_home` names the products that are missing, so the model can say so.

## Order of release

Products first, then Kit. A product with the contract works with older versions of Kit. This version of Kit leaves out a product without the contract and logs `no contract`.
