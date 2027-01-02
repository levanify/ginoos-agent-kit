# What a product tells Kit

Kit knows no product by name. Agent Access says that a product exists, where it is, and its **handle**: the word in front
of its tools, such as `tables` in `tables_read_base`. Everything else Kit reads from the product, in `_meta.kit` of its
normal MCP answers. Models do not see that, and other clients ignore it.

## Connect a product of your own

1. Serve MCP over HTTP at `/mcp`, and take people and agents from Agent Access with `@agent-access/client`.
2. Give each tool a contract, as below. The types are in `@miso-agent-stack/product`.
3. Commit a snapshot of the tools, and compare it in a test, as below.
4. Report what agents did, as below.
5. `agent-access connect --name Invoices --url https://invoices.example.com --handle invoices`, then
   `agent-access permit Invoices --to "Acme" --scopes read,write`.

[Agent Video](../products/video) is the smallest complete example.

A product on Effect gets the steps 1 to 4 from `@miso-agent-stack/product/effect`: it lists its actions once, and the package makes
MCP, the HTTP routes, OpenAPI, the contract and the reports from them. See the
[README of the package](../packages/product/README.md).

## On a tool, in `tools/list`

| Field | Meaning |
| --- | --- |
| `v` | Always `1`. Kit leaves out a tool without it |
| `scope` | `read`, `write` or `publish`: what a connection needs. Otherwise `read` for a tool with `readOnlyHint`, and `write` for any other |
| `retry` | What to do when nobody heard whether a call was done. `read`: send it again. `key`: send the same call with the same key again, and it happens once. `job`: look the job up. `reconcile`: look at the current state first, which is assumed if nothing is said about a write |
| `requires` | Arguments that are optional in the product, but not through Kit, such as the revision that an edit is for |
| `reference` | On a read: the arguments that say which item it opens. Turns on links to it |
| `actionVersion` | Goes up with each change of what the tool takes, returns or needs. Otherwise 1 |
| `home` | `{ "search": "text" }` on the one tool that lists recent work: the argument that takes the words to look for |
| `start` | The text of a button in the home view that calls this tool without arguments |

A tool that only the product's panel should call has `ui.visibility: ["app"]`, as MCP Apps define it. Kit offers it as
`<handle>_<tool>`, marked in the same way, and chat apps keep it from the model.

`panel` is only for panels from before 0.1, which call their tools by plain names. New products do not use it.

## On a result, in `tools/call`

| Field | Meaning |
| --- | --- |
| `items` | From the `home` tool: at most 30 pieces of work, the latest change first, or the best match after a search |
| `refused` | `"request"` if something is wrong with the request itself, such as an old revision. A panel then keeps what it shows. Without this it takes an error as a sign that access may be gone, and empties itself |
| `unconfirmed` | `true` if the product itself does not know whether it was done |
| `writable` | `false` if this person or connection may only read. A panel then offers no way to change something |

An item has `id`, `title`, `type` and `open`, which is `{ "tool", "arguments" }` with the plain name of the tool. `at`
(ISO time of the last change) and `place` are optional.

## Panels

A panel is a `ui://` resource of the product, with the type `text/html;profile=mcp-app`. Kit passes it on with an
address of its own, so two products can use the same one. It writes the handle into the page. Call tools like this, and
the panel works in Kit and without it:

```ts
import { toolName } from "@miso-agent-stack/product/panel";
app.callServerTool({ name: toolName("edit_base"), arguments: { base, revision, edits } });
```

Without a build step, `panelPage` makes the whole panel from one script. It brings the connection to the chat, and what
every panel has to get right: it empties itself when access ends, keeps what somebody typed, sends a change whose
answer was lost as the same change, and asks less often when nobody looks.

```ts
import { panelPage } from "@miso-agent-stack/product/page";
const panel = panelPage("agent-invoices", "Invoices", readFileSync("panel.js", "utf8"));
// panel.resource goes into resources/list, panel.contents into resources/read, and panel.resource.uri into
// `_meta.ui.resourceUri` of the tool that opens it.
```

In TypeScript, keep the script in a folder of its own with `"types": ["@miso-agent-stack/product/bridge"]` in its
tsconfig.json. Then the names of the connection, such as `boot` and `draw`, have types there and nowhere else.

`showPanel` of `@miso-agent-stack/product/testing` shows any panel in a real browser with a stand-in for the chat app.

Put a version or a hash into the address of the panel when its page changes, because chat apps keep pages.

## Stay compatible

Products are released without asking Kit, so each checks itself. In a test of the product, with the lists that it serves
to somebody who may do everything:

```ts
import { checkContract } from "@miso-agent-stack/product/check";
checkContract("tests/kit-contract.json", { tools, resources });
```

It fails if Kit could not work with the tools, if one is gone, or if one changed without a higher `actionVersion`.
`UPDATE_CONTRACT=1` writes the file. Commit it with the change.

Agents also keep old tool lists in open chats. So add an optional argument rather than change one, and keep an old tool
until nobody calls it.

## Report what agents did

```ts
people.record(agent, { action: "edit_base", outcome: "ok", trace: traceOf(request), item: base, ms });
```

`agent` is what `people.agent(request)` returned. `item` is an id, and never a title or anything that somebody wrote. It
does not wait and does not throw. Call `await people.recorded()` when the server stops.

- Report where the action runs, and not at `/mcp`: an agent can come in over HTTP too.
- Leave out reads by tools that only a panel can call. A panel that looks for news is not an agent that did something.
- Kit reports its calls too, and Agent Access shows each once. See the page **Agent actions** there.

## When a product does not answer

Kit remembers the last list of tools for each connection, and uses it when the product is slow or down, so its tools stay
in the chat.

- **Per connection, never shared.** Descriptions can hold details of one organization.
- **Access first.** The list is only used after Agent Access has agreed again, and only for what the connection may do
  now. If the product itself says no, nothing is shown.
- **In memory only**, for the 500 lists used last. A restart forgets them.
- For a connection that Kit has not seen, the description of `kit_home` names the products that are missing.

New fields can be added to version 1 if an older reader can ignore them. Anything else is version 2.
