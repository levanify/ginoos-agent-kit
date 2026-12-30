# Agent Mail SDK

A multi-account email client for people and their agents. Connect Gmail and Outlook, read both inboxes in one place, and pick up a draft in the original mail app.

**Status** • Product research and proposed design, December 30, 2026. No runtime, published package or live mailbox integration yet.

## The first milestone

Connect a personal Gmail account and a Microsoft 365 account. Open an Outlook conversation from the combined inbox, reply to one specific message, attach a file and save. Check that the draft appears in Outlook. Send once, find the sent copy, then archive the conversation. Repeat with Gmail. In both cases the other account must remain untouched.

This exercise tests the expensive mistakes early. Can the client keep the right sender, follow a conversation across folders, preserve a draft edited elsewhere and avoid sending twice after a timeout?

## Research and build plan

| Document | Use it to decide |
| --- | --- |
| [Product and capability roadmap](docs/product.md) | Which workflows ship first, what to learn from Superhuman and Notion Mail, and where agents help |
| [GitHub project review](docs/open-source.md) | What nine open-source projects teach about drafts, sending, offline sync, safety and licensing |
| [Provider implementation guide](docs/providers.md) | How to map features to Gmail and Microsoft Graph, handle sync and budget API traffic |
| [SDK and agent design](docs/design.md) | How to structure the API, protect mailbox data, handle uncertain sends and fit Agent Kit |
| [Delivery and test plan](docs/delivery.md) | What to implement in order and how to prove each step works |

## Recommended direction

- Build a responsive web client and a typed SDK on the same service. Start with Gmail and Google Workspace plus Outlook.com and Microsoft 365 Exchange Online. Add other providers behind a capability check.
- Keep messages and drafts with the provider. The product owns combined views, keyboard navigation, reminders and delayed dispatch. Always show which account will send.
- Start with **human-controlled sending**. A useful first agent workflow finds relevant mail and proposes a reply for review. Keep agent permissions separate from mailbox OAuth.
- Begin Google verification planning at project start. Review [Google’s AI Tools Addendum](https://workspace.google.com/terms/ai-tools/) before committing to the Gmail agent integration. It affects access routes and data use.

The linked references document provider behavior. Priorities, interfaces, safeguards and performance targets are design recommendations. The plan assumes a server with background workers and a web UI, consistent with the adjacent Agent Kit products. It does not require choosing a deployment vendor.
