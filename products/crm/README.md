# Agent CRM SDK

Self-hosted CRM for investment and sales teams. Track people, companies, interactions, deals and follow-ups in the browser, from TypeScript, over HTTP or through MCP.

**v0.2.0 · Pilot release** · [API and MCP guide](docs/integrations.md) · [Release notes](CHANGELOG.md) · [Roadmap](docs/plan.md) · [Market research](docs/research.md)

![Agent CRM daily workspace with sample data](docs/dashboard.png)

## Agent Kit integration

Direct HTTP, the web app and stdio continue to accept local member credentials. Managed deployments have a separate `/kit/mcp` endpoint. It accepts delegated work passes for the bound organization only. The local editor or viewer role and all record restrictions still apply. Use one CRM database and one Access project per workspace.

1. Stop writers and back up the workspace. Review historic linked tasks as described below. Set `CRM_DB`, `PORT=4620` and `CRM_ORIGIN=http://localhost:4620` for local use. Use a trusted HTTPS origin for a remote deployment.
2. Register that origin and the exact resource `http://localhost:4620/kit/mcp` with Access. Set `AGENT_ACCESS_URL`, `AGENT_ACCESS_ID`, `AGENT_ACCESS_SECRET` and `CRM_ACCESS_ORGANIZATION` on the CRM server. Confirm the issuer, project and organization against the workspace owner before running `npm run member -- bind`. An existing binding cannot be silently replaced.
3. Use `npm run member -- list` and `npm run member -- link ACCESS_PERSON_ID CRM_MEMBER_ID` for each verified person. Only active members can be linked. A member may be linked once. Use `npm run member -- unlink ACCESS_PERSON_ID` to remove delegated access. Revoking the member also prevents delegated requests.
4. Start CRM. Set `CRM_MCP` on Kit to the registered resource, then enable that target in Access policy. Connect once to Kit and check `crm_settings`. Managed tools have local names such as `get` so Kit can qualify them once. A viewer sees six read operations. An editor with write scope sees sixteen. No CRM content is listed in Home.

The read-only record view rechecks access when opened, refreshed and brought back into view. Use `crm_get` without a panel when needed. With Kit links enabled, an opaque locator can be attached to a task after reviewing its destination. A link cannot grant permission. Meeting follow-ups commit within CRM. Creating a shared board task is a separate write.

New tables store the installation binding, local mappings and a trace for committed agent writes. Restrict database access and protect backups. To disable the integration, withdraw the target, stop managed requests and remove the managed environment settings. Retain the binding and receipt history. Review membership and token revocation before using a restored backup.

## Upgrading from v0.1.0

Earlier API and MCP writes could discard a task's own private flag or deal restrictions when attaching it to a shared interaction. **Upgrading prevents new exposures. Existing records retain their stored permissions.** A shared task may be intentional, so the upgrade does not guess which tasks to change.

1. Stop the server and stdio agents. Back up the database, update to v0.2.0, then run `npm ci && npm run build`. For Compose, stop the service and rebuild the image. Keep the existing volume.
2. Run `npm run privacy -- review` against the same database. For Compose use `docker compose run --rm crm npm run privacy -- review`. This lists IDs, creators, creation times and versions of all non-private linked tasks. Check with their creators to identify tasks that should be restricted.
3. For each confirmed task, run `npm run privacy -- restrict TASK_ID VERSION` using the current version in the review. For Compose prefix the command with `docker compose run --rm crm`. This makes the task and its history creator-only, reassigns ownership to the creator, and retires earlier write receipts for that task. There is no in-app undo. The source interaction retains its existing visibility and may still contain the task ID.
4. Repeat the review and restart the upgraded service and agents. The command cannot recall previous views or exports. Check who had access and protect earlier backups.

## Try it

Use Node.js 24.15+ and npm.

```sh
git clone https://github.com/levanify/agent-crm-sdk.git
cd agent-crm-sdk
npm ci
npm run build
npm run demo
```

Open the private link printed in your terminal. Demo data is fictional and disappears when you stop the process.

1. Search for Noor Khan and select the contact. Choose **+ Log**. Enter the meeting title, notes and related deal.
2. Select **Create a follow-up**, enter the next action, choose the owner and save. The meeting and task commit together.
3. Find the task in **Follow-ups**. Open it to see the source, change its due date or snooze it. Check the circle to finish it.
4. Open **Pipeline** and select Sales, Investment or Fundraising. Open a deal and choose **Edit** to move it. **History** shows who changed what. Use **Reports** to find deals without an open task.

## Start a persistent workspace

Stop the demo. Run `CRM_NAME="Your name" npm start` or `docker compose up --build`. Open the generated link on the server's first run. Save the token securely. The browser stores it for the tab session and removes the fragment from the address bar. Terminal and Docker logs can contain the initial credential. To avoid printing one, set a strong random `CRM_TOKEN` in the server environment before initializing an empty database. It is ignored on subsequent starts. Use the member CLI for rotation.

Defaults are http://localhost:4600 and SQLite at `data/crm.sqlite`. Compose uses a named volume. One database represents one workspace. Use separate files and ports for separate workspaces. Options are `CRM_DB`, `HOST`, `PORT` and the first-run settings above. Bind to loopback or place behind a trusted HTTPS proxy that preserves Host. Do not expose plain HTTP or the database directory publicly.

### Members and agents

Run these on the host with the same database. For Compose, prefix npm commands with `docker compose exec crm`.

```sh
npm run member -- add "Sales assistant" editor
npm run member -- add "Observer" viewer
npm run member -- list
npm run member -- rotate MEMBER_ID
npm run member -- revoke MEMBER_ID
```

Give each agent its own token. Editors can change every record visible to them. Viewers can read and export visible records. Members share the directory. A deal without a team is shared. Supply `team: []` to restrict it to its creator or list additional member IDs. Linked interactions and tasks require access to every linked deal. A private note or task is creator-only. Sharing boundaries are fixed on creation to protect previous revisions. Use non-sensitive titles on shared records.

### Import, export and backup

**People → Import CSV** previews up to 1,000 rows with the exact header `name,email,company`. Provide a valid email. The importer skips duplicate emails, invalid rows and ambiguous company matches. It creates missing companies by name. **Reports → Export JSON** downloads the current visible records.

For a full backup, run `npm run backup -- data/snapshot.sqlite` with a new destination. This uses SQLite's online backup and verifies integrity. Protect copies like the live database, including history and token hashes. To test a restore, copy the backup to a new file and run `CRM_DB=data/restored.sqlite PORT=4601 npm start`. Verify records and permissions before switching. Restoring also restores earlier credentials. Revoke or rotate affected tokens.

### Development

```sh
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

The browser test can also use `CHROME=/path/to/chromium`. Run the build after edits. Tests use isolated temporary databases. The React entry point `agent-crm-sdk/react` exports Queue, Timeline, Board and Avatar. See [the reference app](app/main.tsx) for callbacks and [its stylesheet](app/style.css) for presentation.

## Scope

This release targets small trusted pilots. The service reads the workspace into memory per operation. The app refreshes every 20 seconds and on window focus. Follow-ups are in-app, with date-only deadlines. There is no external messaging, background calendar sync, hosted identity provider, automated AI inference, configurable stage builder or hard deletion. Archive people, organizations and deals instead. Audit snapshots persist. Do not use for regulated production data without security, retention and operational review.

[Original SDK proposal](docs/sdk.md) and [implementation plan](docs/plan.md) describe future work as well. The [integration guide](docs/integrations.md) and running server's [OpenAPI document](http://localhost:4600/openapi.json) describe v0.1.
