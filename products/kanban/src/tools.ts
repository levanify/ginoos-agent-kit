/** Everything that a person or an agent can do. MCP, HTTP and the page are all made from this list. */
import type { KitItem } from "@miso-agent-stack/product";
import { action, reply } from "@miso-agent-stack/product/effect";
import { DateTime, Effect, Exit } from "effect";
import { Boards, READ_ONLY } from "./boards.js";
import { calls } from "./calls.js";
import { Conflict, Forbidden, Invalid, Missing, Unreachable } from "./refusals.js";
import { report } from "./select.js";
import { commit, enter, find, involved, overview } from "./visit.js";
import { Visitor } from "./visitor.js";

/** Any of them can end so, because each asks the directory first. */
const errors = [Invalid, Forbidden, Missing, Conflict, Unreachable] as const;
const read = { scope: "read", errors } as const;
const write = { scope: "write", errors } as const;
/** A list is `items` for a model, because structured content is an object. */
const said = Effect.fnUntraced(function* <A>(data: A, items?: KitItem[]) {
  const { write, delegated } = yield* Visitor;
  return reply(data, {
    items,
    // The panel offers only what its visitor may do.
    meta: { kanban: { write, delegated } },
    ...(Array.isArray(data) && { structured: { items: data } }),
  });
});
const mayWrite = Effect.gen(function* () {
  const { write } = yield* Visitor;
  if (!write) return yield* new Forbidden({ message: READ_ONLY });
});

export const tools = [
  action({
    ...read,
    ...calls.projects,
    name: "projects",
    description: "Find active projects by name or key. Open a project with project.",
    kit: { retry: "read", actionVersion: 1, home: { search: "text" } },
    run: Effect.fnUntraced(function* ({ text, after }) {
      const needle = text?.toLowerCase() ?? "";
      const all = yield* (yield* enter).list;
      const projects = all.filter(
        (p) => !p.archived && (p.key + " " + p.name).toLowerCase().includes(needle),
      );
      const shown = projects.slice(after, after + 30);
      return yield* said(
        {
          projects: shown,
          ...(projects.length > after + 30 ? { next: after + 30 } : {}),
        },
        shown.map((p) => ({
          id: p.key,
          type: "project",
          title: p.name,
          open: { tool: "project", arguments: { project: p.key } },
        })),
      );
    }),
  }),
  action({
    ...read,
    ...calls.task,
    name: "task",
    description: "Read one task with the current project revision.",
    kit: { retry: "read", actionVersion: 1, reference: ["project", "task"] },
    run: Effect.fnUntraced(function* ({ project, task }) {
      const { tasks, revision } = yield* (yield* enter).get(project);
      const item = tasks.find((t) => t.id === task);
      if (!item) return yield* new Missing({ message: "Task unavailable" });
      return yield* said({ project, revision, task: item });
    }),
  }),
  action({
    ...read,
    ...calls.workspace,
    name: "workspace",
    description: "List projects, organization members and your permissions.",
    kit: { retry: "read", actionVersion: 1 },
    run: Effect.fnUntraced(function* () {
      const visitor = yield* Visitor;
      const { workspace, members, partial } = yield* overview;
      return yield* said({
        ...visitor,
        members,
        directoryPartial: partial,
        projects: yield* workspace.list,
        unread: yield* workspace.unread,
      });
    }),
  }),
  action({
    ...read,
    ...calls.members,
    name: "members",
    description: "Find eligible assignees by name. Use the returned member ID.",
    kit: { retry: "read", actionVersion: 1 },
    run: ({ text, after }) => Effect.flatMap(find(text ?? "", after, 100), (found) => said(found)),
  }),
  action({
    ...read,
    ...calls.inbox,
    name: "inbox",
    description:
      "Latest 100 notifications for the signed-in person. Page backwards using the last ID.",
    kit: { retry: "read", actionVersion: 1 },
    run: Effect.fnUntraced(function* ({ before }) {
      const notices = yield* (yield* enter).inbox(before);
      return yield* said(notices);
    }),
  }),
  action({
    ...write,
    ...calls.markRead,
    name: "markRead",
    description: "Mark your notifications read through an inclusive ID.",
    kit: { retry: "reconcile", actionVersion: 1 },
    run: Effect.fnUntraced(function* ({ through }) {
      yield* mayWrite;
      const done = yield* (yield* enter).markRead(through);
      return yield* said(done);
    }),
  }),
  action({
    ...read,
    ...calls.project,
    name: "project",
    description: "Read a project, ordered tasks, columns, cycles and saved views.",
    kit: { retry: "read", actionVersion: 1 },
    opensPanel: true,
    run: Effect.fnUntraced(function* ({ project }) {
      const board = yield* (yield* enter).get(project);
      return yield* said(board);
    }),
  }),
  action({
    ...read,
    ...calls.search,
    name: "search",
    description:
      "Find matching tasks across active projects or in one project. Filter by assignee ID, priority, overdue or blocked. Descriptions, comments, checklists, links and references are left out: task or project has them.",
    kit: { retry: "read", actionVersion: 2 },
    run: Effect.fnUntraced(function* ({ filter = {}, project }) {
      const found = yield* (yield* enter).search(filter, project);
      return yield* said(
        found.map(({ description, comments, checklist, links, references, ...task }) => task),
      );
    }),
  }),
  action({
    ...read,
    ...calls.metrics,
    name: "metrics",
    description: "Count tasks, estimates, overdue and blocked work and average cycle hours.",
    kit: { retry: "read", actionVersion: 1 },
    run: Effect.fnUntraced(function* ({ project, filter = {} }) {
      const board = yield* (yield* enter).get(project);
      const today = yield* Effect.map(DateTime.now, DateTime.formatIsoDateUtc);
      return yield* said(report(board, filter, today));
    }),
  }),
  action({
    ...read,
    ...calls.history,
    name: "history",
    description: "Read activity in revision order, after an exclusive revision.",
    kit: { retry: "read", actionVersion: 1 },
    run: Effect.fnUntraced(function* ({ project, after, limit }) {
      const events = yield* (yield* enter).history(project, after, limit);
      return yield* said(events);
    }),
  }),
  action({
    ...write,
    ...calls.commit,
    name: "commit",
    description:
      "Apply ordered edits atomically. Use expectedRevision to guard against stale edits and requestId for retries. Use member IDs for assignee and YYYY-MM-DD for dates. New projects start with backlog, todo, doing, review, done. Omit before to append.",
    kit: {
      retry: "key",
      actionVersion: 1,
      requires: ["expectedRevision", "requestId"],
    },
    run: Effect.fnUntraced(function* (change) {
      yield* mayWrite;
      const event = yield* commit(change);
      return yield* said(event);
    }),
  }),
  // The page has the first people of the directory. In a large organization a board can show others too.
  action({
    ...read,
    ...calls.people,
    name: "people",
    description: "Those who have or reported a task of a project.",
    tool: false,
    run: ({ project }) => involved(project),
  }),
];

export type ToolName = Exclude<(typeof tools)[number]["name"], "people">;
export const toolNames = tools.flatMap(({ name }) => (name === "people" ? [] : [name]));

/** For what watches the server. However the database fails, it is not well. */
export const isWell = Effect.gen(function* () {
  const boards = yield* Boards;
  return yield* Effect.map(Effect.exit(boards.ping), Exit.isSuccess);
});
