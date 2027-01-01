# Agent Mail SDK

Typed client for an Agent Mail server. Requires a browser session on the same origin, or a trusted HTTP transport that supplies a single user's authenticated session. No provider tokens belong in the browser. The SDK has no runtime dependencies.

## Read and reply

```ts
import { createMail } from 'agent-mail-sdk'

const mail = createMail()
const { accounts } = await mail.overview()
const page = await mail.search({ folder: 'inbox', unread: true, limit: 30 })
const hit = page.items[0]
if (!hit) throw new Error('No unread mail')
const account = accounts.find(a => a.id === hit.accountId)!
const box = mail.account(account.id)
const original = await box.open(hit.id)
const recipients = original.replyTo.length ? original.replyTo : [original.from]
const draft = await box.drafts.save({
  kind: 'reply',
  parent: hit.id,
  from: account.email,
  to: recipients.map(r => r.email),
  cc: [],
  bcc: [],
  subject: /^re:/i.test(hit.subject) ? hit.subject : 'Re: ' + hit.subject,
  text: 'Friday works for me.',
  files: []
})
```

Show the saved sender, all recipients, subject, content and attachments for review. Preserve the returned draft ID and revision for further saves. A Gmail update can replace the enclosed message ID. Do not use a stale revision.

Only on explicit user submission, persist a fresh intent ID and pass it to `box.send(draft.draftId!, draft.revision, intentId)`. Reuse that same key for a repeated request. Query `box.status(intentId)` for a later check. A checking or submitted result can mean the provider accepted mail before the Sent copy became visible. Never automatically submit again under a different key. The server refuses it, also for a newer revision of the draft, with the code `duplicate`. `rejected` means that the provider refused the request or never got it. Such a draft can be sent again under a new key. A sent result identifies the provider copy. It does not establish recipient delivery.

## Operations

| Method | Behavior |
| --- | --- |
| `overview()` | Connected accounts, identities, provider availability, sync status and counts. `missing` counts messages that the provider could not give. `organizations` lists those that the person is in, and `organization` of an account says which one it was connected for. |
| `connect(provider, accountId?, organization?)` | Begin OAuth. Navigate the same signed-in browser to the returned URL. Pass an existing account ID for reconnection. A person in several organizations has to pass the ID of one for a new mailbox, or gets the code `organization`. |
| `search(query)` | Search cached metadata and previews, with account, folder, tag, date, recipient, sender, unread and attachment filters. Pass the same filters and returned cursor to continue. |
| `searchProvider(term, accountId?)` | Bounded live provider search including bodies. Inspect partial and unavailable account IDs. |
| `account(id).open(messageId)` | Get a single message, sanitized HTML, plain text and base64 file data without changing read state. `omitted` names attachments that only the provider's own client can open. |
| `account(id).thread(threadId)` | Chronological list of conversation members |
| `account(id).update(ids, action)` | Set read, star or tag, move to a folder, archive, trash or restore. Check each result for an error. Up to 100 messages per call. |
| `account(id).drafts.save(draft)` | Save new, reply, replyAll or forward. Always supply the complete desired recipients, body and attachment list. Include draftId and revision on updates, and `copyOf` for a new draft in place of one that can no longer be saved. |
| `account(id).drafts.discard(draftId, revision)` | Discard the identified revision. Gmail discard is permanent. |
| `account(id).send(draftId, revision, key)` | Submit a reviewed draft. Returns a submission record. |
| `account(id).status(key)` | Check one submission and attempt reconciliation. |
| `account(id).settings(name, signature)` | Update display name and plain text signature |
| `account(id).sync()` | Run one change pass, including part of any initial backfill. |
| `account(id).disconnect()` | Disconnect, cancel notification leases where possible and delete local account state. |

Use `createMail({baseUrl, fetch})` for tests or an authenticated server-side transport. The base URL excludes the trailing slash and the API prefix. The default transport sends same-origin cookies. This release provides no agent bearer-token API. Failed HTTP requests raise `MailError` with a code, status and safe message. The code is empty when something in front of Agent Mail answered, such as a proxy, and then what was asked may have happened. Network failures may also throw transport errors. A call makes its request before it returns, so you may empty your form right after it.

## With Effect

`agent-mail-sdk/effect` has the same calls for programs that use Effect 4, which has to be installed there. Each call is an effect. It fails with `MailRefused`, which has the code, the status and the safe message, or with `MailUnreachable` when there was no answer of Agent Mail. After that, what was asked may have happened. Nothing is repeated by itself. An effect asks when it runs, and reads the draft or query at that moment. Give it a copy when your program may change the object before. After a send without an answer, ask for `status` with the same key.

```ts
import { Effect } from 'effect'
import { createMail } from 'agent-mail-sdk/effect'

const mail = createMail()
const unread = mail.search({ folder: 'inbox', unread: true }).pipe(
  Effect.map(page => page.total),
  Effect.catchTag('MailRefused', e => Effect.succeed(e.status === 401 ? 0 : -1))
)
```
