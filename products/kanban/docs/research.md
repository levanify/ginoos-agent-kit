# Workflows behind the first release

A team needs to answer five questions. What work is waiting? Who owns it? What matters next? What is preventing delivery? What changed since I looked? The product documentation below informed these choices.

| Reference | Workflow | SDK decision |
| --- | --- | --- |
| [Trello boards, lists and cards](https://trello.com/guide/trello-101) | Arrange work visually and move it between stages | A project has one ordered board. Dragging a card and an agent moving a task use the same operation. |
| [Trello card members](https://support.atlassian.com/trello/docs/adding-a-member-to-a-card/) and [checklists](https://support.atlassian.com/trello/docs/adding-checklists-to-cards/) | Make responsibility and progress visible on the card | One accountable assignee, a reporter, checklist progress and an inbox. Give a step its own subtask if it needs another owner or deadline. |
| [Jira work types](https://support.atlassian.com/jira-cloud-administration/docs/what-are-issue-types/) and [Kanban backlog](https://support.atlassian.com/jira-software-cloud/docs/use-your-kanban-backlog/) | Triage, order and group work before committing it | Separate backlog, issue keys, epics, stories, bugs, improvements, tasks and subtasks. Parent relationships and blockers are separate graphs. |
| [Atlassian Kanban boards](https://www.atlassian.com/agile/kanban/boards) and [work limits](https://www.atlassian.com/agile/kanban/wip-limits) | Expose bottlenecks and limit work started | Optional hard limits per column. An atomic handoff may free a slot and claim it in one batch. |
| [Linear issue properties](https://linear.app/docs/issue-properties) | Record priority, dates, labels, estimates and dependency relationships | Importance and urgency by date can be queried independently. Blockers resolve when linked work closes. |
| [Linear cycles](https://linear.app/docs/use-cycles) and [custom views](https://linear.app/docs/custom-views) | Plan a time window and reuse a filtered slice of work | Explicit start and end dates, cycle assignment and point totals. Saved project views are shared with colleagues. |
| [Atlassian agile metrics](https://www.atlassian.com/agile/project-management/metrics) | Measure flow and delivery | Column counts, completion, overdue and blocked counts, estimates and average elapsed cycle time. |

## Product boundaries

The unit of access is an Agent Access organization. Every project in it is shared with all current members. This keeps a delegated task accessible to its recipient. Organizations with sensitive projects should use separate organizations until narrower permissions exist.

The first release focuses on planning, execution and handoffs. Future work includes private project roles and groups, reminder delivery, recurring cycles with rollover, automation rules, file storage, calendar integrations and cross-project roadmaps. Each needs its own access and delivery guarantees. The SDK currently stores HTTP(S) references, exposes history for polling and never fetches a user-provided attachment URL.
