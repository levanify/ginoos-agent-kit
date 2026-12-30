import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import {
  change,
  filters,
  KanbanError,
  key,
  report,
  requireThat as check,
} from "./index.js";
import type { Visit, Visitor } from "./visit.js";

/**
 * What Kit and other clients are told of a tool: docs/product-contract.md in agent-kit. A `write` is
 * hidden from an agent that may only read, and refused for one that calls it anyway.
 */
type Contract =
  | {
      scope: "read";
      retry: "read";
      /** The inputs that name one thing, which others can then refer to. */
      reference?: string[];
      /** Lists recent work. It says which input takes the words to look for. */
      home?: { search: string };
    }
  | {
      scope: "write";
      /** `key`: safe to send again with the same requestId. `reconcile`: read the state first. */
      retry: "key" | "reconcile";
      /** Inputs that Kit must send, although others may leave them out. */
      requires?: string[];
    };
const read = { scope: "read", retry: "read" } as const;
/** One piece of work that Kit shows at home. */
interface Item {
  id: string;
  type: string;
  title: string;
  open: { tool: string; arguments: Record<string, unknown> };
}

/** Everything that an agent can do. HTTP and MCP are both made from this list. */
export function actions(visit: Visit) {
  const { visitor } = visit;
  function tool<Input extends z.ZodObject, Result extends object>(given: {
    description: string;
    contract: Contract;
    input: Input;
    run: (input: z.output<Input>) => Promise<Result>;
    items?: (result: Result) => Item[];
    /** Its result can be shown in the project panel. */
    panel?: true;
  }) {
    return {
      ...given,
      async run(value: unknown) {
        const input = given.input.parse(value);
        check(
          given.contract.scope === "read" || visitor.write,
          "Read-only session",
          "forbidden",
        );
        const result = await given.run(input);
        return { result, items: given.items?.(result) };
      },
    };
  }
  return {
    projects: tool({
      description:
        "Find active projects by name or key. Open a project with project.",
      contract: { ...read, home: { search: "text" } },
      input: z.strictObject({
        text: z.string().max(200).optional(),
        after: z.int().nonnegative().default(0),
      }),
      run: async ({ text, after }) => {
        const needle = text?.toLowerCase() ?? "";
        const projects = (await visit.enter())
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
      items: ({ projects }) =>
        projects.map((p) => ({
          id: p.key,
          type: "project",
          title: p.name,
          open: { tool: "project", arguments: { project: p.key } },
        })),
    }),
    task: tool({
      description: "Read one task with the current project revision.",
      contract: { ...read, reference: ["project", "task"] },
      input: z.strictObject({
        project: key,
        task: z.string().min(1).max(160),
      }),
      run: async ({ project, task }) => {
        const snapshot = (await visit.enter()).get(project);
        const item = snapshot.tasks.find((t) => t.id === task);
        check(item, "Task unavailable", "missing");
        return { project, revision: snapshot.revision, task: item };
      },
    }),
    workspace: tool({
      description: "List projects, organization members and your permissions.",
      contract: read,
      input: z.strictObject({}),
      run: async () => {
        const { workspace, members, partial } = await visit.overview();
        return {
          ...visitor,
          members,
          directoryPartial: partial,
          projects: workspace.list(),
          unread: workspace.unread(),
        };
      },
    }),
    members: tool({
      description:
        "Find eligible assignees by name. Use the returned member ID.",
      contract: read,
      input: z.strictObject({
        text: z.string().max(160).optional(),
        after: z.int().nonnegative().default(0),
      }),
      run: ({ text, after }) => visit.find(text ?? "", after, 100),
    }),
    inbox: tool({
      description:
        "Latest 100 notifications for the signed-in person. Page backwards using the last ID.",
      contract: read,
      input: z.strictObject({ before: z.int().positive().optional() }),
      run: async ({ before }) => (await visit.enter()).inbox(before),
    }),
    markRead: tool({
      description: "Mark your notifications read through an inclusive ID.",
      contract: { scope: "write", retry: "reconcile" },
      input: z.strictObject({ through: z.int().positive() }),
      run: async ({ through }) => (await visit.enter()).markRead(through),
    }),
    project: tool({
      description:
        "Read a project, ordered tasks, columns, cycles and saved views.",
      contract: read,
      input: z.strictObject({ project: key }),
      run: async ({ project }) => (await visit.enter()).get(project),
      panel: true,
    }),
    search: tool({
      description:
        "Find matching tasks across active projects or in one project. Filter by assignee ID, priority, overdue or blocked.",
      contract: read,
      input: z.strictObject({
        project: key.optional(),
        filter: filters.optional(),
      }),
      run: async ({ filter, project }) =>
        (await visit.enter()).search(filter, project),
    }),
    metrics: tool({
      description:
        "Count tasks, estimates, overdue and blocked work and average cycle hours.",
      contract: read,
      input: z.strictObject({ project: key, filter: filters.optional() }),
      run: async ({ project, filter }) =>
        report((await visit.enter()).get(project), filter),
    }),
    history: tool({
      description:
        "Read activity in revision order, after an exclusive revision.",
      contract: read,
      input: z.strictObject({
        project: key,
        after: z.int().optional(),
        limit: z.int().optional(),
      }),
      run: async ({ project, after, limit }) =>
        (await visit.enter()).history(project, after, limit),
    }),
    commit: tool({
      description:
        "Apply ordered edits atomically. Use expectedRevision to guard against stale edits and requestId for retries. Use member IDs for assignee and YYYY-MM-DD for dates. New projects start with backlog, todo, doing, review, done. Omit before to append.",
      contract: {
        scope: "write",
        retry: "key",
        requires: ["expectedRevision", "requestId"],
      },
      input: change,
      run: visit.commit,
    }),
  };
}
export type Tools = ReturnType<typeof actions>;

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
const { version } = z
  .object({ version: z.string() })
  .parse(
    JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ),
  );
const mimeType = "text/html;profile=mcp-app";
export async function mcp(request: Request, tools: Tools, visitor: Visitor) {
  const { write, delegated } = visitor;
  const server = new McpServer({ name: "agent-kanban", version });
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
    const { description, contract, input, panel, run } = tool;
    if (contract.scope === "write" && !write) continue;
    server.registerTool(
      name,
      {
        description,
        inputSchema: input,
        annotations: { readOnlyHint: contract.scope === "read" },
        _meta: {
          kit: { v: 1, actionVersion: 1, ...contract },
          ...(panel ? { ui: { resourceUri: uri } } : {}),
        },
      },
      async (args: unknown) => {
        try {
          const { result, items } = await run(args);
          return {
            content: [{ type: "text" as const, text: JSON.stringify(result) }],
            structuredContent: Array.isArray(result)
              ? { items: result }
              : { ...result },
            _meta: {
              kanban: { write, delegated },
              kit: items ? { items } : {},
            },
          };
        } catch (err) {
          const failure = problem(err);
          return {
            isError: true,
            _meta: {
              kit:
                failure.status === 500
                  ? { unconfirmed: true }
                  : { refused: "request" },
              error: { code: failure.error },
            },
            content: [{ type: "text" as const, text: JSON.stringify(failure) }],
          };
        }
      },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
