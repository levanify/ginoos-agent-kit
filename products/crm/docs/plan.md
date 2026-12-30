# Implementation plan

## First customer and scope

Start with a small private investment team that depends on introductions and repeat contact. Run a B2B sales pilot in parallel to test that the same model handles buying committees, concurrent opportunities and renewals. This order is a recommendation. Investment sourcing exercises the harder relationship and confidentiality requirements early.

The first usable product is a daily workspace with five views. **Today** shows overdue, due, waiting, and missing next steps. **People and companies** shows affiliations, owners and a chronological history. **Pipeline** shows deal cards, stage age and next action. **Review** resolves import matches and agent suggestions. **Reports** starts with overdue work and open deals by stage. Every view must be reachable by keyboard and show the same authorized records as an SDK query.

## Delivery sequence

Each row is a proposed issue. Complete the rows in order within each milestone unless independent. Advance on demonstrated behavior. Timing depends on staffing, connector choice and pilot requirements.

| ID  | Deliverable                | Acceptance test                                                                                                                                                                                                                                                  |
| --- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | Discovery and fixtures     | Walk through a sanitized week with both pilots. Record current time to find context, missed follow-ups, source systems, sensitive fields and one migration sample each. Agree on what counts as a meaningful interaction.                                        |
| 02  | Access and storage         | Create a workspace, members, groups, private notes, deal teams, audit history, schema migrations and a backup/restore test. A second workspace and a colleague excluded from a deal cannot discover it through any interface.                                    |
| 03  | Directory and import       | Create, edit, archive, search and export people and organizations. Support multiple emails, phones, domains, tags, owner, source and dated roles. Preview CSV mappings, flag ambiguous matches and explain rejected rows. Reimport creates zero duplicates.      |
| 04  | Interaction timeline       | Record meetings, calls, emails, introductions and notes manually, with participants, direction, timestamps, links and visibility. A meeting linked to two deals appears once on the company timeline. A job change preserves the old employer on prior meetings. |
| 05  | Follow-up queue            | Allow an owner, deadline, time zone, reminder, priority, snooze, reassignment, waiting for reply, complete and reopen. Include personal reminders without a deal. Test daylight saving changes, overdue ordering and duplicate reminder delivery.                |
| 06  | Configurable deal board    | Ship sales and sourcing templates, stage history, owners, stakeholder roles, typed custom fields, amount, currency, expected date, pass/loss reason and saved filters. Moving one card never moves another opportunity for the same company.                     |
| 07  | SDK and app pilot          | Deliver TypeScript, HTTP, MCP, React views, Docker setup, sample data and examples for rows 02–06. Run the README demo via app and agent against the same database. Check review, audit and recovery after a stale edit.                                         |
| 08  | First mailbox and calendar | Choose Microsoft 365 or Google Workspace from pilot usage. Support scoped opt-in, backfill limits, exclusions, incremental sync, disconnect and reconciliation. A rescheduled meeting updates once. A canceled meeting never counts as contact.                  |
| 09  | Assisted follow-up         | Generate cited meeting briefs, suggested tasks, draft replies and inactivity alerts. Accept, edit or dismiss suggestions. A real reply ends the waiting alert. An auto-reply does not. No external send in this release.                                         |
| 10  | Network and coverage       | Add relationship owners, introduction paths, coverage targets and stale relationships. Explain each result from visible evidence. Excluding a private mailbox removes its influence on rankings and counts.                                                      |
| 11  | Investment workflows       | Add sourcing attribution, diligence, committee reviews, portfolio handoff and fundraising. Revisit a passed target and track two parallel fundraises without losing the original decision or double-counting commitments.                                        |
| 12  | Sales workflows            | Add lead routing and conversion, products, forecast snapshots, quota, renewal creation and customer handoff. Convert twice safely, reproduce last quarter's forecast and exclude renewals outside the period.                                                    |
| 13  | Platform expansion         | Add the second mail provider, Salesforce and HubSpot import adapters, signed webhooks, workflow rules, shared dashboards, custom lists and metadata APIs. Replaying an event cannot enroll a contact twice.                                                      |
| 14  | Enterprise rollout         | Add provisioning, retention and legal hold policies, export controls, audit export, restore drills, monitoring and load tests. Validate isolation, access revocation, deletion and recovery with each pilot before production data is admitted.                  |

**Milestones** · 01–02 establish the foundation. 03–07 deliver a manual-entry alpha. 08–10 form a connected beta. 11 and 12 can proceed independently on the shared model. 13–14 expand distribution. Move any security or operational requirement needed for live data ahead of that pilot. Use synthetic or sanitized data until then.

## Template behavior

### Investment origination

Source → Screen → Diligence → Investment committee → Closing → Invested. Allow Pass from any open stage. Capture sector, geography, thesis, round, check size, target, responsible partner, intermediary, co-investors and introduction chain. Require a decision owner and rationale to pass, with an optional revisit date. A new round creates a linked pursuit. A correction to the existing decision uses a recorded reopen event.

Diligence has owners, deadlines and restricted document references. Before committee review, require a memo and recorded conflict review status. Keep votes, conditions and rationale restricted. An agent can summarize visible materials without casting a vote or clearing a conflict. On investment, create a portfolio coverage plan with board contacts and the next check-in.

Report sourced, screened and invested counts by primary source and cohort. Show assisted introductions separately. For example, two introducers on one deal produce one sourced deal and one assisted credit when one is primary.

### Fundraising and investor relations

Target → Contacted → Meeting → Diligence → Soft circle → Signed, with Declined available throughout. Track each limited partner (LP) against each fund, with consultants, decision makers, target allocation, nonbinding indication, signed amount, currency, close date and next reporting obligation. Record changes as dated events. A $3m indication replaced by a $2m signed commitment contributes $2m signed and zero outstanding indication. Keep the fund administrator authoritative for actual capital movements.

### B2B sales

Qualify a lead against existing people and accounts. Record disqualification or convert to Discovery → Qualified → Proposal → Negotiation → Won or Lost. Require a buyer and next step before Proposal, a reason for Lost, and a final amount and close date for Won. Support champion, evaluator, blocker and economic buyer per opportunity. Link products and quote references. A win starts onboarding and optionally schedules a renewal owned by customer success.

Group pipeline by owner, team, stage, close period and currency. Show weighted open amount as the sum of amount × probability for eligible open opportunities. Keep forecast categories separate from this calculation. A $100k deal at 40% and a $50k deal at 80% yield $80k weighted. Never sum currencies without an explicit exchange rate and date. Snapshot forecasts weekly to show changes, slippage, win rate and sales cycle.

## Rules for the daily queue

1. List open tasks by owner and local due date. Snoozing delays notification while preserving the original due date. Distinguish a date-only task from a timed deadline.
2. Show active deals without an open next step in a separate section. A single overdue task should never also count as a missing next step.
3. Show the last meaningful interaction with channel and source. Default to held meetings, connected calls and human replies. Exclude calendar invites, bulk email, bounces and internal notes. Display the last outbound attempt separately.
4. For a promised reply, track the thread and intended participant. A matching human reply prompts review, while an unrelated email leaves the reminder in place. Never auto-complete an independent promise to send something.
5. Recommend introductions using recent two-way activity, distinct interactions and explicit introductions. Show reasons such as “two meetings in 90 days, last reply 9 days ago.” Do not infer a strong tie from mass mail or shared event attendance. Let people correct the suggestion.

## Build, integrate and defer

- **Build** the directory, relationship evidence, activity history, task lifecycle, deal rules, permissions, review experience, reports and developer contracts. Provide bulk import/export so teams can migrate in or out.
- **Integrate** email, calendars, call transcripts, notifications, enrichment with field provenance, document storage, e-signature, quotes, investor portals and portfolio reporting. Track provider ownership, consent, failure state and last successful sync.
- **Defer** native telephony, outbound campaigns, full configure-price-quote, marketing automation, support ticketing, fund accounting, virtual data rooms, native mobile apps and arbitrary custom code. Add sequences only after suppression, opt-outs, delivery limits, human approval and stop-on-reply work end to end.

## Pilot scorecard

Proposed targets to calibrate with the pilots, not measured results. Compare each team to its own baseline over four weeks.

| Measure            | How to evaluate                                                                                                    | Decision                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Time to context    | Median time to identify the last conversation, owner and next step across 20 sample contacts per team              | Aim for under 30 seconds and faster than the incumbent.                                                  |
| Follow-up coverage | Open deals with an owned, dated next step divided by all open deals, measured weekly                               | Aim for at least 90%. Review missing and overdue counts separately.                                      |
| Missed promises    | Manually confirmed commitments overdue by more than one business day divided by commitments due                    | Seek a reduction of at least 25% from baseline.                                                          |
| Suggestion quality | Compare 100 annotated conversations to suggestions. Measure correct suggestions and missed commitments separately. | Aim for 90% precision and 80% recall before enabling broadly.                                            |
| Integrity          | Replay imports and sync, revoke access during a query, exercise all interfaces and restore a backup                | Block release on duplicate writes, unauthorized disclosure, unapproved sends or unexplained record loss. |

**First engineering milestone** · Prepare a deterministic fixture with two workspaces, a restricted deal, a shared contact who changes employers, two opportunities and one promised deck. Implement rows 02–05 against it before spending time on inbox integrations. The first end-to-end test should ask “What do I owe Noor?” and verify the owner, deadline, source, authorization and retry behavior.
