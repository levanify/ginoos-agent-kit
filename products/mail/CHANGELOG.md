# Changelog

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
