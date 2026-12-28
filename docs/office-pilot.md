# Office pilot

Use one Agent Kit connection in each chat app. Sign in to the same organization in both. Each app has its own consent and can be revoked separately. Office grants spreadsheets, documents and decks together. Files and history stay in the product.

## Try it locally

From the Agent Kit repository with the sibling checkouts listed below, with Docker running, use two terminals.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

```sh
pnpm plugins http://127.0.0.1:19674/mcp
```

The demo runs Kit, Access and Office with temporary storage. Use sample data. The terminal gives the location of a temporary key. In the local Access sign-in page, select **I run this server** and enter the key there. Keep it out of chat, plugin files and client settings. Stop the demo with Ctrl+C. Its data is deleted on shutdown. A new demo requires a new connection.

The generated local marketplace is in `dist/agent-kit`. It includes Claude and Codex manifests, the server URL and a skill for resuming work. For a client that supports a local marketplace, use this directory. For a client that accepts a direct MCP URL, use the same URL without installing a second copy. A remote connector needs a reachable HTTPS service. Never forward, tunnel or publish the demo. Client support for local URLs, app panels and panel placement varies.

## Run the checks

- `pnpm check` runs type checking and the gateway tests with only this repository.
- `pnpm pilot` runs the full disposable integration with local Access, Office, Sites and headless Chrome. Stop the demo first. It uses ports 19671–19674 and a fresh PostgreSQL 16 container.
- In Agent Access run `pnpm check` and `pnpm --filter @agent-access/node test:containers`.

The demo and pilot expect these sibling checkouts with dependencies installed.

| Repository | Required setup |
| --- | --- |
| agent-access-sdk | Use v0.2.2. Run `pnpm install --frozen-lockfile`. |
| agent-office-sdk | Use Bun 1.5 with the built chat editor. Set `BUN_BIN` to the absolute path of Bun if the repository's local runtime is absent. Build from this checkout with `"$BUN_BIN" --bun run --filter @office/app build`. |
| agent-sites-sdk | Only the full pilot needs this. Use v0.3.0. Install its workspace dependencies with pnpm. |

The gateway uses Node 22.19 or newer and pnpm 10. The packed Access client in `vendor/` comes from Access v0.2.0. To refresh it, pack `@agent-access/client` in the Access workspace, replace the archive under the same name and refresh the lockfile.

## Connect a private deployment

1. Run Agent Access with persistent storage and a stable HTTPS origin. Back up its database before upgrading. Startup adds product selections to connections and a table for short-lived product passes. Existing standalone connections keep their original behavior.
2. Register Kit and Office as separate projects in that Access server. Use a private directory for the generated files. Run these in the Access checkout with the correct domains.

```sh
pnpm agent-access connect --server https://access.example.com --name "Agent Kit" --url https://kit.example.com --scopes read,write --out kit.env
pnpm agent-access connect --server https://access.example.com --name Office --url https://office.example.com --scopes read,write --out office.env
```

3. Give each server only its own three Access settings. Each project ID is its `AGENT_ACCESS_ID`. Configure the Office server with its own database, storage, compiled chat UI and `OFFICE_ADDRESS=https://office.example.com`. Its registered MCP URL must match exactly.
4. Set `KIT_POLICY` on **Access**. Replace the example IDs with the registered project and directory IDs. Restart Access after an operator changes this setting.

```sh
KIT_POLICY='{"gateway":"project_kit","grants":[{"target":"project_office","principals":["group:grp_finance"],"scopes":["read","write"]}]}'
```

A principal can be `organization:org_ID`, `group:grp_ID` or `member:org_ID:usr_ID`. Matching grants combine within the chosen organization. Use read alone for viewers. Delegated rights are limited by the connection, project and current grants. Office and Sites still check individual file permissions. Kit policy governs the gateway. Review existing direct product access separately and keep downstream MCP endpoints private for a Kit-only rollout.

5. Add the following to Kit's private environment file. Run `node --env-file=/private/path/kit.env src/main.ts` in the Kit checkout. The server listens on 127.0.0.1. Put an HTTPS reverse proxy in front of it. Preserve the Authorization header and OAuth challenge. Route the MCP and protected resource metadata paths to Kit.

```sh
KIT_ORIGIN=https://kit.example.com
OFFICE_MCP=https://office.example.com/mcp
PORT=4600
```

6. Check that `GET /.well-known/oauth-protected-resource/mcp` identifies Kit and Access. An anonymous `POST /mcp` should return 401 with the metadata URL. Generate the client package with `pnpm plugins https://kit.example.com/mcp`. Only the endpoint goes into the package. For Claude Desktop, use the remote connector flow with the HTTPS URL where available. For Codex, add the generated marketplace or the same remote MCP server. Connect each client and select the same organization.

## Add or remove Sites

Register Sites with Access, set up Sites with its own credentials and isolated site domain, then add its project ID and allowed principals to the Access grants. Set `SITES_MCP` on Kit to its registered endpoint and restart Kit. Refresh tool discovery. Connections that explicitly opted into future products can use Sites once authorized. Others must reconnect to approve Sites. Publishing is off by default. See [installation](installation.md) for the additional permissions and version checks.

To withdraw Sites, remove its grant from Access and reload the policy, then remove `SITES_MCP` and restart Kit. Keep the Sites database. Office IDs and the Kit URL remain unchanged. Remove a single app from **Your agents** to revoke only that connection.

## Desktop acceptance check

Run this in the actual applications before marking the desktop milestone complete. The automated browser uses a test host for panels.

1. In Claude, create a workbook called Quarterly revenue. Set B1 to 120, B2 to 50 and B3 to `=B1-B2`. Open the panel and edit B1 to 150 by hand.
2. In a fresh Codex chat, find the workbook through Kit, read history and confirm the same file ID. Change B2 to 55. Generate a document and slide deck from the calculated profit of 95.
3. In Claude, verify the new values and both new files. Change a paragraph and slide title in the panels. Reopen them in Codex. Record each app version and whether the editor appeared beside chat, inline, fullscreen or only as text.
4. Give another person editor access. Test independent edits, a conflicting edit to the same cell, a retried save and a downgrade to viewer. Verify no silent overwrite or duplicate save.
5. Enable Sites for one person, edit the same draft from both clients, then disable and restore Sites. Confirm the other person retains only Office. Revoke one client and verify the other still works.
