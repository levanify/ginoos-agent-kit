# Install Agent Kit

One Kit URL connects a chat client to the products a person may use. Connect each client once and choose the same organization. The next client can read the saved work and its history. Kit does not copy conversations between clients.

## Start with one product

1. Start [Agent Access v0.2.2](https://github.com/levanify/agent-access-sdk/releases/tag/v0.2.2) and the product you want. Keep each product's storage and backups. Use the same Access server for all of them.
2. Register Kit and each product separately in Access. Give each service its own project ID and secret. The [Office setup](office-pilot.md#connect-a-private-deployment) shows the commands. For another product, change the name, URL and project ID.
3. Set `KIT_POLICY` on **Access** with your actual IDs. The following allows one organization to work in Office. Restart Access after changing the policy.

```json
{
  "gateway": "project_kit",
  "grants": [
    {
      "target": "project_office",
      "principals": ["organization:org_team"],
      "scopes": ["read", "write"]
    }
  ]
}
```

4. Copy `.env.example` to a private `kit.env` and set Kit's Access credentials, public HTTPS origin and the exact registered MCP URL for each enabled service. Omit every other product. One Office URL covers spreadsheets, documents and decks.
5. Run `docker compose up -d --build` for the gateway. The other services run separately. Alternatively, use Node 22.19 or newer and pnpm 10 with `pnpm install --frozen-lockfile` and `node --env-file=kit.env src/main.ts`. Kit listens on loopback port 4600. Proxy HTTPS to that port, preserving the Authorization and WWW-Authenticate headers. Keep downstream MCP endpoints private if Access through Kit should be the only route.
6. Check `/healthz` and `/.well-known/oauth-protected-resource/mcp`. A request without a token to `/mcp` should receive HTTP 401. Health checks only confirm the gateway is running.

## Run it

Kit writes one line of JSON for each tool call, with the product, the tool, how long it took and the outcome:
`ok`, `refused`, `denied`, or `unconfirmed` when no clear answer came. A line with `look` names a product that
did not answer within five seconds while Kit made a list. Its tools stay in the chats that had them. The reason
`no contract` means that the product is too old for this version of Kit: upgrade the product. The lines hold no
tokens and nothing that people wrote.

When it is told to stop, Kit finishes the calls under way, for up to 55 seconds. Give it that long before you
kill it. It keeps no data that matters after a restart, so you can run several behind one address. It does not limit how much one person
asks for: do that in the proxy.

## Connect the chat apps

For a remote connector, enter the Kit HTTPS URL ending in `/mcp`. For local Claude or Codex plugin installations run `pnpm plugins https://kit.example.com/mcp` with your own address. The generated marketplace in `dist/agent-kit` contains the URL and a skill. Keep all secrets on the servers.

Choose the organization and products at sign-in. By default, a connection keeps a fixed selection. People can explicitly include future work products. They can remove an app under **Your agents** in Access. Reconnect to change a selection.

Use `kit_home` to find a file or reopen it by ID. A compatible client can show the panel alongside chat, inline or fullscreen. The client controls placement. Clients without panel support can still use the tools. See the [desktop checklist](office-pilot.md#desktop-acceptance-check) before rolling out a particular app version.

## Add or withdraw a product

Kit reads from each product which tools to offer: see the [product contract](product-contract.md). Update the
products before Kit.

Add a grant for its Access project and its URL in Kit. Restart both services and refresh tool discovery. Only people with a matching grant and existing product rights can use it. Remove the grant first to revoke access, then remove the URL. Keep databases and identities unchanged so a later reactivation finds the same files.

| Service | Tested release | Kit setting | Open work |
| --- | --- | --- | --- |
| Office | [0.1.0-beta.10](https://github.com/levanify/agent-office-sdk/releases/tag/v0.1.0-beta.10) | `OFFICE_MCP` | `office_open` |
| Sites | [0.3.1](https://github.com/levanify/agent-sites-sdk/releases/tag/v0.3.1) | `SITES_MCP` | `sites_preview_site` |
| Tables | [0.7.0](https://github.com/levanify/agent-tables-sdk/releases/tag/v0.7.0) | `TABLES_MCP` | `tables_read_base` |
| Whiteboard | [0.5.1](https://github.com/levanify/agent-whiteboard-sdk/releases/tag/v0.5.1) | `WHITEBOARD_MCP` | `whiteboard_read_board` |
| Video | [0.1.0 with Kit support](https://github.com/levanify/agent-video-sdk/tree/9a69467c856c4cd51f261be1516a9516ec4f0b05) | `VIDEO_MCP` | `video_open_video` |
| Brain | [0.3.1](https://github.com/levanify/agent-brain-sdk/releases/tag/v0.3.1) | `BRAIN_MCP` | `brain_search`, `brain_open` |
| Memory | [0.7.1](https://github.com/levanify/agent-memory-sdk/releases/tag/v0.7.1) | `MEMORY_MCP` | `memory_recall` |

**Memory** requires an ordinary grant and a top-level `"personal": ["project_memory"]` in the same Access policy. Use your actual project ID. Everyone must check it separately. Memory is private to the person in the selected organization. Shared search excludes Memory and Brain content.

**Sites** supports drafts by default. To allow publication, register both Kit and Sites with publish scope, add `publish` to the Sites grant and set `KIT_SITES_PUBLISH=1` on Kit. People then tick publishing themselves when they connect. Supply the approved version together with `expected_draft` and `expected_live` from the reviewed state. Use null for the first live version. Review again on a conflict.

**Harness** is optional. In [Harness v0.2.0](https://github.com/levanify/agent-harness-sdk/releases/tag/v0.2.0), configure the same Access server and set `KIT_MCP` to the exact Kit MCP URL. Connect it under Products. This mode keeps other saved connections inactive. Native clients work independently of Harness.

## Video

### Try the integration locally

Install the locked pnpm dependencies in sibling checkouts of `agent-access-sdk`, `agent-video-sdk` and `agent-kit`. Use Node 24, FFmpeg with FFprobe, Chromium and DejaVu Sans. Set `CHROMIUM` to your Chromium executable if needed. From the Kit checkout run `pnpm demo:video`. It starts a temporary Access server, Video Studio and the gateway on loopback. It needs neither Docker nor the other products.

Connect a local client to `http://127.0.0.1:19674/mcp`. Choose **I run this server**, enter the temporary key from the file identified in the terminal and approve Video. Use the same sign-in at `http://127.0.0.1:19675/studio`. Keep the key private. Use synthetic data only. Stop with Ctrl+C to delete the demo data. Run this demo separately from the Office pilot because they share ports.

### Add Video to an installation

1. [Set up Video](https://github.com/levanify/agent-video-sdk#work-with-other-people) with its own persistent database, HTTPS origin and credentials for the same Access server as Kit. Register `https://video.example.com/mcp` as the resource, replacing the example domain. Use Agent Access mode. A single-owner server cannot accept delegated connections.
2. Add an entry like this to the existing `grants` array in Access's `KIT_POLICY`. Substitute the registered Video project and intended principal. For read-only review grant just `read`. Project-level permissions still apply.

```json
{
  "target": "project_video",
  "principals": ["organization:org_team"],
  "scopes": ["read", "write"]
}
```

3. Set `VIDEO_MCP=https://video.example.com/mcp` on Kit. Restart Access and Kit, then refresh tool discovery. Reconnect clients with a fixed product selection to include Video. Omit the setting to leave Video disabled.
4. In `kit_home` choose **New video** or search by title. Use `video_open_video` to open the timeline. In a second client, use the same organization, find the same project and read its current revision before editing. Share projects with other people through Studio.
5. Call `video_start_render`, poll `video_render_status` for the same revision and inspect a frame with `video_inspect_frame`. Synchronous rendering may exceed Kit's 50-second call deadline. Follow the returned `studio` link to review or download the MP4. A Kit token is only valid at Kit. Direct Video API downloads need a separate Video token.

Run `KIT_VIDEO_RENDER=1 pnpm suite` with the full set of sibling repositories to include an actual MP4 render and frame inspection in the multi-product test.

## Check an upgrade

**From 0.1.0-beta.3:** update every product to the version in the table first, then Kit. Connections stay as they are.

**From 0.1.0-beta.2:** update every product to the version in the table first, then Kit. The new products also work with beta.2, so you can do this one at a time. This version of Kit leaves out a product that is older, and its log says `no contract`. Connections stay as they are.

Back up Access before the additive migration. Standalone connections retain their own audiences. Owners of existing standalone installations must register the Kit URL and consent once per app. Review direct access separately. To disable delegation, unset `KIT_POLICY` on Access and restart it.

Run `pnpm check` in this repository. The [Office and Sites pilot](office-pilot.md) runs with `pnpm pilot`. For `pnpm suite`, install the sibling checkouts listed in [pilot/revisions.txt](../pilot/revisions.txt) with their locked dependencies. Use Chrome, Docker and Bun 1.5.0. Tests use temporary local data. The workflow in `.github/workflows/check.yml` shows the exact setup.

The beta uses the Office editor, Sites preview and Video timeline. The other panels focus on cell edits, frame moves and labels, source navigation, and personal memory review. More operations are available through product tools. A conflict can require a person to resolve overlapping changes. Reopen the latest state before retrying and reuse the same change ID for an identical request.
