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
- Agent Mail needs Node.js 26 and is licensed under Apache-2.0. The SDK package holds the licence.

Gmail and Outlook have only been tested against simulated providers. See [release verification](docs/release.md).
