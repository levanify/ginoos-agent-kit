# agent-crm-sdk

A proposed self-hosted CRM for investment and sales teams. People and agents should be able to answer three questions from the same records.

- Who knows this person, and how?
- What happened last time, and what did we promise?
- Who needs to do what next, by when?

**Status** · Product discovery and implementation plan. No runnable SDK yet.

[Market research](docs/research.md) · [Implementation plan](docs/plan.md) · [SDK design](docs/sdk.md)

## Product decision

Build one relationship history with configurable pipelines. Start with the work between a meeting and the next interaction. Add investment origination, fundraising and sales as templates with their own fields, stage rules and reports. Keep an individual's identity independent of their employer, and an organization's identity independent of any one transaction.

Deliver a TypeScript SDK, HTTP API, MCP tools, embeddable React views and a small self-hosted app. The same permission checks and change history apply to every interface. These are recommendations based on the other Agent Kit projects.

## First demo

On Monday, Maya from Northbank introduces Noor at Lumen to Alex. Alex promises to send a deck on Thursday. Import the contacts, record the introduction and meeting, and assign Alex the follow-up. On Thursday the agent can show Alex the promise and its source, draft a message and open the right deal. Alex records the send and sets a date to check for a reply.

- **Investment team** · Maya receives sourcing credit. A restricted investment committee note stays out of the shared relationship history. If the team passes, the reason and revisit date survive a new funding round.
- **Sales team** · Noor is the champion on one opportunity and the budget owner on another. Sending the deck updates the relevant opportunity only. A renewal later gets its own forecast and next step.

The first release succeeds when both teams can complete this workflow manually and through an agent, with no duplicate tasks on retry and no disclosure of restricted work. Automatic inbox capture follows after the manual path is reliable.
