import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  change,
  filters,
  key,
  report,
  KanbanError,
  type Workspace,
  type Session,
} from "./index.js";

export function actions(db: Workspace, s: Session) {
  function tool<T extends z.ZodObject>(
    description: string,
    schema: T,
    fn: (input: z.output<T>) => unknown,
  ) {
    return {
      description,
      schema,
      run: (value: unknown) => fn(schema.parse(value)),
    };
  }
  return {
    projects: tool(
      "Find active projects by name or key. Open a project with project.",
      z.strictObject({
        text: z.string().max(200).optional(),
        after: z.int().nonnegative().default(0),
      }),
      ({ text, after }) => {
        const needle = text?.toLowerCase() ?? "";
        const projects = db
          .list()
          .filter(
            (p) =>
              !p.archived &&
              (p.key + " " + p.name).toLowerCase().includes(needle),
          );
        return {
          projects: projects.slice(after, after + 30),
          ...(projects.length > after + 30 ? { next: after + 30 } : {}),
        };
      },
    ),
    task: tool(
      "Read one task with the current project revision.",
      z.strictObject({ project: key, task: z.string().min(1).max(160) }),
      ({ project, task }) => {
        const snapshot = db.get(project);
        const item = snapshot.tasks.find((t) => t.id === task);
        if (!item) throw new KanbanError("missing", "Task unavailable");
        return { project, revision: snapshot.revision, task: item };
      },
    ),
    workspace: tool(
      "List projects, organization members and your permissions.",
      z.strictObject({}),
      () => ({
        ...s,
        members: s.members.slice(0, 1000),
        directoryPartial: s.directoryPartial || s.members.length > 1000,
        projects: db.list(),
        unread: db.unread(),
      }),
    ),
    members: tool(
      "Find eligible assignees by name. Use the returned member ID.",
      z.strictObject({
        text: z.string().max(160).optional(),
        after: z.int().nonnegative().default(0),
      }),
      ({ text, after }) => {
        const matches = s.members.filter((m) =>
          m.name.toLowerCase().includes(text?.toLowerCase() ?? ""),
        );
        return {
          members: matches.slice(after, after + 100),
          partial: !!s.directoryPartial,
          ...(matches.length > after + 100 ? { next: after + 100 } : {}),
        };
      },
    ),
    inbox: tool(
      "Latest 100 notifications for the signed-in person. Page backwards using the last ID.",
      z.strictObject({ before: z.int().positive().optional() }),
      (q) => db.inbox(q.before),
    ),
    markRead: tool(
      "Mark your notifications read through an inclusive ID.",
      z.strictObject({ through: z.int().positive() }),
      (q) => db.markRead(q.through),
    ),
    project: tool(
      "Read a project, ordered tasks, columns, cycles and saved views.",
      z.strictObject({ project: key }),
      (q) => db.get(q.project),
    ),
    search: tool(
      "Find matching tasks across active projects or in one project. Filter by assignee ID, priority, overdue or blocked.",
      z.strictObject({ project: key.optional(), filter: filters.optional() }),
      (q) => db.search(q.filter, q.project),
    ),
    metrics: tool(
      "Count tasks, estimates, overdue and blocked work and average cycle hours.",
      z.strictObject({ project: key, filter: filters.optional() }),
      (q) => report(db.get(q.project), q.filter),
    ),
    history: tool(
      "Read activity in revision order, after an exclusive revision.",
      z.strictObject({
        project: key,
        after: z.int().optional(),
        limit: z.int().optional(),
      }),
      (q) => db.history(q.project, q.after, q.limit),
    ),
    commit: tool(
      "Apply ordered edits atomically. Use expectedRevision to guard against stale edits and requestId for retries. Use member IDs for assignee and YYYY-MM-DD for dates. New projects start with backlog, todo, doing, review, done. Omit before to append.",
      change,
      db.commit,
    ),
  };
}
export function problem(err: unknown) {
  if (err instanceof z.ZodError)
    return {
      status: 400,
      error: "invalid",
      message: err.issues
        .map((i) => i.path.join(".") + " " + i.message)
        .join(", "),
    };
  if (err instanceof KanbanError)
    return {
      status: { missing: 404, conflict: 409, forbidden: 403, invalid: 400 }[
        err.code
      ],
      error: err.code,
      message: err.message,
    };
  return { status: 500, error: "internal", message: "Request failed" };
}
const panel = readFileSync(
  new URL("./web/panel.html", import.meta.url),
  "utf8",
);
const uri =
  "ui://agent-kanban/project-" +
  createHash("sha256").update(panel).digest("hex").slice(0, 16) +
  ".html";
const mimeType = "text/html;profile=mcp-app";
export async function mcp(
  request: Request,
  tools: ReturnType<typeof actions>,
  write: boolean,
  delegated = false,
) {
  const server = new McpServer({ name: "agent-kanban", version: "0.2.0" });
  server.registerResource("Kanban project", uri, { mimeType }, async () => ({
    contents: [
      {
        uri,
        mimeType,
        text: panel,
        _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
      },
    ],
  }));
  for (const [name, tool] of Object.entries(tools)) {
    const mutates = name === "commit" || name === "markRead";
    if (mutates && !write) continue;
    server.registerTool(
      name,
      {
        description: tool.description,
        inputSchema: tool.schema,
        annotations: { readOnlyHint: !mutates },
        _meta: {
          kit: {
            v: 1,
            actionVersion: 1,
            ...(name === "task" ? { reference: ["project", "task"] } : {}),
            scope: mutates ? "write" : "read",
            retry: name === "commit" ? "key" : mutates ? "reconcile" : "read",
            ...(name === "commit"
              ? { requires: ["expectedRevision", "requestId"] }
              : {}),
            ...(name === "projects" ? { home: { search: "text" } } : {}),
          },
          ...(name === "project" ? { ui: { resourceUri: uri } } : {}),
        },
      },
      async (args: unknown) => {
        try {
          const result = tool.run(args);
          const projects =
            name === "projects"
              ? z
                  .object({
                    projects: z.array(z.object({ key, name: z.string() })),
                  })
                  .parse(result).projects
              : undefined;
          return {
            content: [{ type: "text" as const, text: JSON.stringify(result) }],
            structuredContent: Array.isArray(result)
              ? { items: result }
              : z.record(z.string(), z.unknown()).parse(result),
            _meta: {
              kanban: { write, delegated },
              kit: {
                ...(projects
                  ? {
                      items: projects.map((p) => ({
                        id: p.key,
                        type: "project",
                        title: p.name,
                        open: {
                          tool: "project",
                          arguments: { project: p.key },
                        },
                      })),
                    }
                  : {}),
              },
            },
          };
        } catch (err) {
          return {
            isError: true,
            _meta: {
              kit:
                problem(err).status === 500
                  ? { unconfirmed: true }
                  : { refused: "request" },
              error: { code: problem(err).error },
            },
            content: [
              { type: "text" as const, text: JSON.stringify(problem(err)) },
            ],
          };
        }
      },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
