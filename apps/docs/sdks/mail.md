# Mail

A self-hosted email client for Gmail and Outlook that brings multiple accounts into one unified inbox.

[Source](https://github.com/levanify/ginoos-agent-kit/tree/main/products/mail) · [v%mail%](%mail-release%) · Node 26 · port 3000 · [Full reference](/reference/sdks/mail)

**Use Mail when** you want a self-hosted web client across multiple mailboxes. Drafts sync with Gmail and Outlook so you can pick them up in their native apps anytime.

::: warning No agent access
Mail is intentionally excluded from Agent Kit. Google imposes strict restrictions on AI access to Gmail, so agents cannot connect to Mail.
:::

::: warning Not yet tested with live mailboxes
Mail has only been tested with synthetic messages and mocked Gmail and Outlook responses. Use it for personal testing, and [read the release notes](https://github.com/levanify/ginoos-agent-kit/blob/main/products/mail/docs/release.md) for what's still open.
:::

[Try the demo](https://github.com/levanify/ginoos-agent-kit/tree/main/products/mail#try-it-locally) · [Connect Gmail and Outlook](https://github.com/levanify/ginoos-agent-kit/blob/main/products/mail/docs/setup.md) · [Use from code](https://github.com/levanify/ginoos-agent-kit/blob/main/products/mail/docs/sdk.md)

## Good to know

- Nothing is sent until you review the draft and click **Send now**.
- If a response from Gmail or Outlook is lost in transit, Mail flags it instead of retrying automatically—check your Sent folder before resending.
- Sharing an organization never exposes one person's mailbox to anyone else.
- A mailbox belongs to the organization it was connected for. Whoever leaves that organization can't open it anymore, and it stops syncing.
- What Mail stores is encrypted with `MAIL_KEY`. Keep a copy of that key: without it nobody can read the data. See [Data and backups](/integrate/data).
