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
    workspace: tool(
      "List projects, organization members and your permissions.",
      z.strictObject({}),
      () => ({ ...s, projects: db.list(), unread: db.unread() }),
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
export async function mcp(
  request: Request,
  tools: ReturnType<typeof actions>,
  write: boolean,
) {
  const server = new McpServer({ name: "agent-kanban", version: "0.1.0" });
  for (const [name, tool] of Object.entries(tools)) {
    const mutates = name === "commit" || name === "markRead";
    if (mutates && !write) continue;
    server.registerTool(
      name,
      {
        description: tool.description,
        inputSchema: tool.schema,
        annotations: { readOnlyHint: !mutates },
      },
      async (args: unknown) => {
        try {
          return {
            content: [
              { type: "text" as const, text: JSON.stringify(tool.run(args)) },
            ],
          };
        } catch (err) {
          return {
            isError: true,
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
