# Private deployment

Use a small, controlled pilot with test accounts. The mail service can read, change and send real mail when configured. Protect the service origin and files accordingly.

## Authentication and storage

1. In `products/mail`, run `pnpm install` and `pnpm build`. Copy `.env.example` to `.env` and make it readable only to the service user.
2. Use the exact browser origin in `MAIL_ORIGIN`, including the port. Use HTTPS outside localhost. A reverse proxy should preserve the host, scheme and request origin, allow uploads up to 39 MB and redact callback query strings. Keep the API and browser on one origin.
3. Generate two independent secrets. Run `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` twice. Use one for `MAIL_KEY` and one for `OWNER_KEY`. Keep them out of source control, chat, logs and image layers. Retain the original MAIL_KEY across restarts.
4. For several people, replace OWNER_KEY with `AGENT_ACCESS_URL`, `AGENT_ACCESS_ID` and `AGENT_ACCESS_SECRET` from your Agent Access registration. Register the callback at `/access/callback`. Leave agent tools disabled. Each person owns their own accounts, and nobody else in the organization sees them. A mailbox belongs to the organization that it was connected for. When the person leaves it, the mailbox is closed to them and no longer synced. A single OWNER_KEY is one shared identity and is appropriate only for one operator.
5. Configure one or both providers below. Start with `node --env-file=.env src/main.ts`. Sign in, then choose Account settings and Connect. Complete provider consent separately for each mailbox. Use Reconnect for lost access.

### The database

The data is in Postgres. Without more settings that is the folder `data/mail.postgres`, and nothing has to be installed. Only one process can use a folder at a time, so stop Agent Mail before another program opens it.

| Setting | |
| --- | --- |
| `DATABASE_URL` | A Postgres server, for example `postgres://mail:password@db.example.com/mail`. The login has to own the database and needs no other rights. Several Agent Mail servers can share it, with the same `MAIL_KEY` |
| `DATABASE_POOL` | The most connections of one Agent Mail to that server. 5 if not set |
| `SQLITE_FILE` | Fills a new, empty database on that server from the file of 0.1.0, for example `data/mail.sqlite`. Later starts ignore it |

**From 0.1.0.** Stop Agent Mail and make a backup of `data`. Without `DATABASE_URL`, the file `data/mail.sqlite` moves by itself at the next start into the folder `data/mail.sqlite.postgres`, which is used from then on. The file is only read. Delete it when everything is there, because it still holds the encrypted access of mailboxes that you disconnect later.

**Backup.** Copy the folder while Agent Mail is stopped, or use the tools of your Postgres server. Keep `MAIL_KEY` somewhere else. Without it nobody can read the data.

### What it holds

The service stores encrypted grants, synced metadata including previews, collection state, account preferences, cursors and submission records. The table names, the ids of people, organizations, accounts and messages, and the number of rows remain visible. The service fetches real bodies and file bytes on demand. Outbound drafts live with the provider. Preserve the database and key separately. Validate backups and retention against provider policy before use. Disconnect removes active local records, except a one-way fingerprint for each sent draft, which stops the same draft from being sent again after the mailbox is connected again. It also attempts to stop the notification lease and revoke the Google grant. Also remove access through the provider's security settings, particularly on Microsoft. Separately expire any backup copies. The service does not delete your provider mailbox.

## Gmail

- In Google Cloud enable Gmail API. Configure OAuth branding, audience and test users. Create a Web application client with the exact redirect URI `http://localhost:3000/oauth/gmail` for local testing or the equivalent HTTPS origin.
- Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Request `gmail.modify` and `userinfo.email`. Offline access allows refresh. The application uses the Google user ID to bind a reconnect.
- A public server-side client accessing restricted Gmail data should plan for verification and assessment. Check the [Google scope guide](https://developers.google.com/workspace/gmail/api/auth/scopes) and [verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification). Testing-mode grants may expire quickly.

## Outlook.com and Microsoft 365

- In Microsoft Entra register a Web application for the intended organizational and personal Microsoft account types. Use `http://localhost:3000/oauth/outlook` or the matching HTTPS callback. This release targets the global Microsoft cloud and the common authorization endpoint.
- Configure delegated `User.Read`, `Mail.ReadWrite`, `Mail.Send` and `offline_access`. Set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` to the application ID and secret value. Store the expiration date separately for rotation.
- A tenant administrator may need to grant consent. See the [Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference). Shared mailboxes, Send As and on-premises Exchange are outside this release.

## Optional notifications

The default worker polls eligible connected accounts roughly once a minute. The web app refreshes the list every 30 seconds when visible. A notification triggers the same incremental sync. Polling repairs missed or repeated notifications. Notifications require a reachable HTTPS origin.

**Google.** Create a [Pub/Sub topic for Gmail](https://developers.google.com/workspace/gmail/api/guides/push) in the same Google Cloud project. Grant publish permission to `gmail-api-push@system.gserviceaccount.com`. Configure an authenticated push subscription to `/hooks/gmail` with audience equal to its absolute URL and a dedicated service account. Configure the Pub/Sub signing permissions in the [authentication guide](https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions). Set `GMAIL_TOPIC` to the full projects/.../topics/... name, `GMAIL_SUBSCRIPTION` to projects/.../subscriptions/... and `GMAIL_PUSH_SERVICE_ACCOUNT` to the signing email. The service verifies issuer, audience, service email and subscription. A watch renews daily.

**Microsoft.** Set `GRAPH_PUSH=1`. Allow Graph validation requests and POSTs to `/hooks/outlook`. The worker registers basic notifications, checks subscription ID and client state, and renews before expiry. [Microsoft’s delivery guidance](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks) describes endpoint availability requirements. A failed registration leaves polling enabled.

## Docker

```sh
docker build -f products/mail/Dockerfile -t agent-mail-sdk .   # at the top of the repository
docker run --rm -p 127.0.0.1:3000:3000 agent-mail-sdk
```

For authenticated mode, pass `--env-file .env -e HOST=0.0.0.0 -v agent-mail-data:/app/data` before the image name. It keeps its data in the volume. With `DATABASE_URL` in `.env` it needs no volume. Keep the host port bound to loopback behind a trusted proxy. On a network with a private package registry CA, BuildKit can mount it for the install step using `--secret id=ca,src=/path/to/ca.crt`. The image runs as the unprivileged node user.
