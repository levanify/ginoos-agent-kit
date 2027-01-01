# 0.3.0 verification

The target is private use. Automated tests use synthetic fixtures. They do not contact live mail providers, deliver real messages, validate consent with a tenant administrator or establish service-level guarantees.

## Reproduce

Use Node.js 26 and `npm install --global pnpm@10.34.11`. Install dependencies with `pnpm install`. Point `CHROMIUM` at a local Chromium executable, use the system Chromium at `/usr/bin/chromium`, or install a test browser with `pnpm exec playwright install chromium`.

```sh
pnpm check
pnpm audit --prod
pnpm pack:sdk
```

| Suite | What it exercises |
| --- | --- |
| [Operations](../tests/operations.test.ts) | Every SDK function as its owner, twice, and as a stranger, an agent, a removed person and nobody |
| [Sending](../tests/sending.test.ts) | Every answer of a provider to a send, followed by every event: a message is delivered at most once |
| [Syncing](../tests/syncing.test.ts) | What stays in the list after partial changes, unreadable messages, outages and an expired history |
| [Attachments](../tests/attachments.test.ts) | Files when a message is read, forwarded and saved |
| [Requests](../tests/requests.test.ts) | The exact requests to simulated Gmail and Outlook for every operation and action |
| [Endpoints](../tests/endpoints.test.ts), [HTTP](../tests/server.test.ts) | Sign-in, callbacks, other sites, size limits, forged notifications |
| [Promises](../tests/promises.test.ts) | No mail, address or token in errors and logs, background syncs, hostile HTML, and every operation on the first database |
| [Random](../tests/random.test.ts) | Invented HTML, MIME, ids and searches. The nightly run tries more |
| [Together](../tests/together.test.ts) | What has to happen once although requests and servers overlap: a send, a renewal of a token, a sync, a connected mailbox. Organizations, and the move from the file of 0.1.0 |
| [Core](../tests/core.test.ts), [Providers](../tests/providers.test.ts) | Encryption, paging, conflicts, mocked OAuth, refresh, history resets, uploads and throttling |
| [Commands](../tests/commands.test.ts) | Refused settings, a private start, the move from 0.1.0, the preview, and the packed SDK in another project |
| [Chromium](../tests/browser.test.ts) | Review before sending, hostile mail, reply, forward, keyboard triage, attachments and autosave |

Set `TEST_DATABASE_URL` to a Postgres server to run the same tests there, each in its own database. CI runs both.

[catalogue.json](../catalogue.json) names the tests of each endpoint, function and command. Publishing a GitHub release for a tag such as `mail-v0.3.0` runs the check again and attaches the SDK package with its checksum.

The Docker image was built as a separate non-root runtime. A client installed from the SDK tarball exercised a synthetic reply through Sent in both demo accounts over HTTP. The package uses browser sessions and contains no mail server or provider secrets.

## Before external use

Use controlled mailboxes and approved test recipients. Perform these checks for personal Gmail, managed Workspace, Outlook.com and Microsoft 365 Exchange Online. Record provider, date, app version and the observed result without recording customer content.

1. Register the web applications as described in [setup](setup.md). Verify partial consent, tenant denial, token renewal and reconnect with the wrong account.
2. Connect two providers and two mailboxes from the same provider. Confirm account isolation, exact sender identity, pagination and results from each provider's own application.
3. Save a Unicode draft with an inline image and PDF. Verify it independently in the provider UI. Edit from the provider and check for a conflict before accepting a local overwrite.
4. Test new mail, reply to an earlier parent, reply all, Bcc-only and forward. Confirm the recipient receives one copy and the expected files. Verify Sent after a delayed response. Compare a transport rejection and a later bounce.
5. Move messages and change labels in both clients. Test nested folders, lost notifications, an expired history or delta cursor and an offline web client.
6. Test limits on the intended tenant, including a file above the Graph upload-session threshold. Verify failed uploads cannot silently send an incomplete draft.
7. Rotate the owner key, remove an Agent Access user, revoke provider access and disconnect. Check outstanding work, encrypted storage, subscriptions and backup deletion procedures.
8. Complete provider review, permission disclosures, accessibility checks on target devices, load testing and security review before general availability.

## Known limits

- Live verification requires dedicated OAuth registrations, consenting test accounts and permitted recipients. These were unavailable during implementation. The public Gmail verification and any applicable security assessment are outstanding.
- The inbox is message-based with a conversation reader. Reading leaves read state under explicit user control. The combined account list uses the first connected identity for a brand-new draft until changed. Replies use their receiving mailbox.
- One sync pass processes a Gmail backfill page of 100 messages or a Graph delta page per tracked folder. Large histories can take time. Local search decrypts and filters cached summaries in process. Body search retrieves up to 35 provider matches per account. Ordering and syntax follow each provider.
- All outgoing attachments together are capped at 25 MB before encoding. Transport or tenant limits may be lower. Files are buffered in memory. The client supports regular file attachments. Reopen a partially saved provider draft before retrying a failed upload. The reader names embedded Outlook items and cloud references, which only Outlook can open and forward. Protected mail and antivirus scanning require separate handling.
- Draft revision checks reduce conflicting updates. Another client can still modify a draft between the last read and a provider write. A failed multi-step Graph save may leave a partial native draft. Inspect Drafts before saving a copy. There is no durable offline editor.
- Pending submissions appear in Sent for follow-up. An ambiguous Gmail send without a returned message ID may require manual reconciliation. No automatic resend occurs, and its draft cannot be sent again, even after an edit. The composer then says to look in Sent first and offers to save a copy, which can be sent. Provider acceptance does not guarantee delivery.
- Several servers can share one Postgres database. Tests ran them as two services over one database, and not on two machines. Notifications of one second are one sync only on the server that got them. A mailbox whose server stopped in the middle of its work waits for up to 30 seconds. There is no public registration, compliance certification or agent send endpoint.
