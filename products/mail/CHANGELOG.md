# Changelog

## 0.1.0

Changes since 0.1.0-beta.1:

- A draft whose send may have worked can no longer be sent a second time after an edit. Before, an uncertain send followed by an edit could deliver the message twice.
- A message that the provider refused, for example while the account needed a reconnect, can be sent again unchanged. Before, it said "Already submitted".
- Reconnecting a mailbox during a sync keeps the new access. Before, the sync could put the old one back.
- A notification that is too large gets 413 instead of 500.
- Agent Mail needs Node.js 26 and is licensed under Apache-2.0. The SDK package holds the licence.

Gmail and Outlook have only been tested against simulated providers. See [release verification](docs/release.md).
