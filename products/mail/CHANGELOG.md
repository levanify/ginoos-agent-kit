# Changelog

## 0.3.1 (2 January 2027)

Agent Mail is now in the repository [ginoos-agent-kit](https://github.com/levanify/ginoos-agent-kit), in the folder
`products/mail`. New releases are there, under names such as `mail-v1.2.3`. Older ones stay where they are.
If you build the image yourself, do it at the top of that repository: `docker build --file products/mail/Dockerfile .`

**Repaired**

- One account that could not be read stopped the mail of everybody, every minute. Now only that account gets no new mail, and the log names it once.
- During a long sync, one error could end the claim on a mailbox, so that a second server could work with it at the same time. Now the claim is renewed again after any error.
- Whoever opens, saves or sends while the mailbox is busy waits a minute at most. Then the answer is `busy` with status 409, and nothing was done. Before, there was no end to the wait.
- `createMail` of `agent-mail-sdk` says "The answer is not from Agent Mail." when a proxy in front of Mail answered with an error of its own. The error is a `MailError` with an empty code. Before, it had no message, or was a `TypeError`.
- A sync ends after 30 minutes, and the next one goes on where it stopped.
- Messages that you tick on the page while an earlier change is still being saved stay ticked. Before, the ticks went away when that change was done.
- A server that is told to stop ends within nine seconds, before Docker ends it. It could take a minute. A message that is being sent has six seconds to end. If Gmail or Outlook did not answer by then, the page says that it is not clear whether it was sent, and it is not sent a second time, also not after the restart. A save without an answer says that it could not be confirmed.
- Whoever still waits for a busy mailbox when the server stops gets `busy` with status 409. Nothing was done then.
- An idle connection to the server stays open for 250 seconds, which is longer than load balancers keep one. It was 5 seconds, and then a load balancer in front of Mail answered 502 now and then. When the server stops, they close at once.

The database does not change.

## 0.3.0 (1 January 2027)

Agent Mail is written with Effect now. Nothing that you use changes: the addresses, the answers, the page, the settings and the stored data are as in 0.2.0.

**To upgrade:**

1. If people sign in through Agent Access, update its server to [0.5.1](https://github.com/levanify/agent-access-sdk/releases/tag/v0.5.1) first. It repairs a security fault, and its notes say whom that concerns. With only an owner key there is nothing to do here.
2. Make a backup of the database, then start the new version. Keep `MAIL_KEY` as it is. The database does not change.
3. To go back, start 0.2.0 again. It reads what 0.3.0 wrote, also a message whose send is not confirmed yet.

**What is better:**

- Agent Mail has the client 0.5.1 of Agent Access. A session that Agent Access ended because somebody proved that the address is theirs ends here at once. Before, it could last up to two minutes more.
- When Agent Access is gone for a moment, Agent Mail asks a second time before it says that it cannot be reached.
- When Gmail or Outlook says with a date how long to wait, Agent Mail waits until then. Before, it always waited one minute.
- New: `agent-mail-sdk/effect` has the SDK for programs that use Effect, and needs `effect` 4.2.3 there. Each call is an effect that fails with `MailRefused` or `MailUnreachable`. `agent-mail-sdk` stays as it is and needs no package.

**Known limits:** Gmail and Outlook have only been tested against simulated providers. See [release verification](docs/release.md).

## 0.2.0

Agent Mail now keeps its data in Postgres. Usually you have nothing to do.

- **Make a backup of `data` first.** At the first start, the file `data/mail.sqlite` moves into the folder `data/mail.sqlite.postgres`, and the log says how many rows it moved. Every row is compared. The file stays as it was, and Agent Mail no longer reads it. It still holds the encrypted access of mailboxes that you disconnect later, so delete it once you have seen that everything is there.
- Keep `MAIL_KEY` as it is. The records stay encrypted with it in the same way. With another key nothing moves and Agent Mail does not start.
- To go back to 0.1.0, start that version again. It opens the old file, without what happened since. Before you send a draft there, look in Sent.
- New: `DATABASE_URL` names a Postgres server. `DATABASE_POOL` limits the connections to it. `SQLITE_FILE` fills a new, empty database there from the file of 0.1.0. Without `DATABASE_URL`, only one process can use the folder at a time.
- Several servers can share one Postgres database. A mailbox is worked with by one of them at a time. When a server stops in the middle of its work, that mailbox waits for up to 30 seconds.
- A mailbox belongs to the organization that it was connected for. Who leaves that organization in Agent Access cannot open it any more, and it is no longer synced. Mailboxes from 0.1.0, and those of people without an organization, stay the person's own. Who is in several organizations chooses one in Account settings.
- The SDK has two new optional fields, `organization` of an account and `organizations` of the overview, and `connect` takes an organization as its third argument. It is needed only by a person in several organizations. Without it the answer is then the new error `organization`.
- Several requests that need a new token at the same moment share one renewal. Before, each asked the provider, which may end the access of a mailbox.
- The same mailbox connected twice at the same moment is one account. Before, it could become two.
- A sign-in at Gmail or Outlook goes on after a restart of the server.
- Agent Mail ends the work that runs before it stops.

## 0.1.0

Changes since 0.1.0-beta.1:

- A draft whose send may have worked can no longer be sent a second time after an edit. Before, an uncertain send followed by an edit could deliver the message twice.
- A message that the provider refused, or that never reached it, can be sent again from the same composer, as it was or after an edit.
- When it is unclear whether a message was sent, the composer says to look in Sent first and offers "Save as copy".
- A draft that the provider refused to save, for example because of its limit, is saved again later. Before, it had to become a copy.
- A renewal that Microsoft asks for during a sync is no longer lost.
- A second page of a list keeps refreshing after 15 minutes.
- An Outlook message that is only a remote picture says so, and no longer shows its HTML.
- Reconnecting a mailbox during a sync keeps the new access. Before, the sync could put the old one back.
- A notification that is too large gets 413 instead of 500.
- A draft that was sent, or may have been, stays closed for sending when its mailbox is disconnected and connected again. The same holds when two people connect one mailbox. Before, it could go out twice. Of a disconnected mailbox only a one-way fingerprint of each such draft stays.
- An Outlook message no longer disappears from the inbox when Outlook names only what changed in it, and it can still be starred or marked as read afterwards.
- One message that Gmail or Outlook cannot give no longer stops the whole mailbox. The list and the accounts say how many are missing, and every sync tries them again.
- The list stays while a mailbox is read again because the provider no longer knows its history. Before, it was empty until everything was back.
- The first sync of Gmail brings 100 messages a minute instead of 35, after any new mail. A sync that takes long no longer skips the next one.
- A mailbox that got a new address sends from it as soon as it is connected again, and capitals in an address no longer matter.
- An Outlook message with an attached mail or a cloud file names that attachment. Forwarding it says that this works only in Outlook, instead of leaving one more unfinished draft for each try.
- A picture of 3 MB or more stays inside an Outlook message. Before, it became an attachment.
- A file with an unusual type or without a name no longer stops a forward.
- "Save as copy" keeps an answer in its conversation, and the keys R, A and F do nothing on a draft.
- Two programs that open a new database at the same moment both start. Before, one could stop with an error.
- The SDK has three new optional fields: `missing` of an account, `omitted` of an opened message and `copyOf` of a draft.
- Agent Mail needs Node.js 26 and is licensed under Apache-2.0. The SDK package holds the licence.

Gmail and Outlook have only been tested against simulated providers. See [release verification](docs/release.md).
