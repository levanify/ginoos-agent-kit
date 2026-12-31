import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Outcome } from "@agent-access/client";
import type { KitItem, KitTool } from "@agent-kit/product";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  change,
  filters,
  KanbanError,
  key,
  report,
  requireThat as check,
  type Task,
} from "./index.js";
import type { Visit } from "./visit.js";

type Contract = KitTool & Required<Pick<KitTool, "scope" | "retry">>;
const read = {
  v: 1,
  scope: "read",
  retry: "read",
  actionVersion: 1,
} as const satisfies Contract;
const write = { v: 1, scope: "write", actionVersion: 1 } as const;

function tool<Input extends z.ZodObject, Result extends object>(given: {
  description: string;
  /** What Kit is told: docs/product-contract.md in agent-kit. A `write` is not for who may only read. */
  contract: Contract;
  input: Input;
  run: (visit: Visit, input: z.output<Input>) => Promise<Result>;
  /** What Kit shows at home. */
  items?: (result: Result) => KitItem[];
  /** The project panel opens with its result. */
  panel?: true;
}) {
  return {
    ...given,
    async run(visit: Visit, value: unknown) {
      const input = given.input.parse(value);
      check(
        given.contract.scope === "read" || visit.visitor.write,
        "Read-only session",
        "forbidden",
      );
      const result = await given.run(visit, input);
      return { result, items: given.items?.(result) };
    },
  };
}
/** Without what can be long, because an agent reads everything that it gets. */
const listed = ({
  description,
  comments,
  checklist,
  links,
  references,
  ...task
}: Task) => task;
/** Everything that an agent can do. MCP, HTTP and the page are all made from this list. */
export const tools = {
  projects: tool({
    description:
      "Find active projects by name or key. Open a project with project.",
    contract: { ...read, home: { search: "text" } },
    input: z.strictObject({
      text: z.string().max(200).optional(),
      after: z.int().nonnegative().default(0),
    }),
    run: async (visit, { text, after }) => {
      const needle = text?.toLowerCase() ?? "";
      const all = await (await visit.enter()).list();
      const projects = all.filter(
        (p) =>
          !p.archived && (p.key + " " + p.name).toLowerCase().includes(needle),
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
    run: async (visit, { project, task }) => {
      const snapshot = await (await visit.enter()).get(project);
      const item = snapshot.tasks.find((t) => t.id === task);
      check(item, "Task unavailable", "missing");
      return { project, revision: snapshot.revision, task: item };
    },
  }),
  workspace: tool({
    description: "List projects, organization members and your permissions.",
    contract: read,
    input: z.strictObject({}),
    run: async (visit) => {
      const { workspace, members, partial } = await visit.overview();
      return {
        ...visit.visitor,
        members,
        directoryPartial: partial,
        projects: await workspace.list(),
        unread: await workspace.unread(),
      };
    },
  }),
  members: tool({
    description: "Find eligible assignees by name. Use the returned member ID.",
    contract: read,
    input: z.strictObject({
      text: z.string().max(160).optional(),
      after: z.int().nonnegative().default(0),
    }),
    run: (visit, { text, after }) => visit.find(text ?? "", after, 100),
  }),
  inbox: tool({
    description:
      "Latest 100 notifications for the signed-in person. Page backwards using the last ID.",
    contract: read,
    input: z.strictObject({ before: z.int().positive().optional() }),
    run: async (visit, { before }) => (await visit.enter()).inbox(before),
  }),
  markRead: tool({
    description: "Mark your notifications read through an inclusive ID.",
    contract: { ...write, retry: "reconcile" },
    input: z.strictObject({ through: z.int().positive() }),
    run: async (visit, { through }) => (await visit.enter()).markRead(through),
  }),
  project: tool({
    description:
      "Read a project, ordered tasks, columns, cycles and saved views.",
    contract: read,
    input: z.strictObject({ project: key }),
    run: async (visit, { project }) => (await visit.enter()).get(project),
    panel: true,
  }),
  search: tool({
    description:
      "Find matching tasks across active projects or in one project. Filter by assignee ID, priority, overdue or blocked. Descriptions, comments, checklists, links and references are left out: task or project has them.",
    contract: { ...read, actionVersion: 2 },
    input: z.strictObject({
      project: key.optional(),
      filter: filters.optional(),
    }),
    run: async (visit, { filter, project }) =>
      (await (await visit.enter()).search(filter, project)).map(listed),
  }),
  metrics: tool({
    description:
      "Count tasks, estimates, overdue and blocked work and average cycle hours.",
    contract: read,
    input: z.strictObject({ project: key, filter: filters.optional() }),
    run: async (visit, { project, filter }) =>
      report(await (await visit.enter()).get(project), filter),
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
    run: async (visit, { project, after, limit }) =>
      (await visit.enter()).history(project, after, limit),
  }),
  commit: tool({
    description:
      "Apply ordered edits atomically. Use expectedRevision to guard against stale edits and requestId for retries. Use member IDs for assignee and YYYY-MM-DD for dates. New projects start with backlog, todo, doing, review, done. Omit before to append.",
    contract: {
      ...write,
      retry: "key",
      requires: ["expectedRevision", "requestId"],
    },
    input: change,
    run: (visit, input) => visit.commit(input),
  }),
};
export type Tools = typeof tools;
export type ToolName = keyof Tools;
export const toolNames = Object.keys(tools) as ToolName[];

/** The ID of what a call is about, for the list of what agents did. Anything else could be somebody's words. */
const about = z.object({
  project: key.optional().catch(undefined),
  task: z
    .string()
    .regex(/^[A-Z][A-Z0-9]{0,11}-\d+$/)
    .optional()
    .catch(undefined),
});
/** Every call passes here, however it came, and Agent Access hears of those by agents. */
export async function call(visit: Visit, action: ToolName, value: unknown) {
  const start = performance.now();
  const { project, task } = about.safeParse(value).data ?? {};
  const record = (outcome: Outcome) =>
    visit.record({
      action,
      outcome,
      item: task ?? project,
      ms: performance.now() - start,
    });
  try {
    const answer = await tools[action].run(visit, value);
    record("ok");
    return answer;
  } catch (err) {
    // Every write is one transaction, so nothing changed.
    record(problem(err).status >= 500 ? "failed" : "refused");
    throw err;
  }
}

/** By name, because build.mjs puts the class itself into more than one file. */
const isOutage = (err: unknown) =>
  err instanceof Error &&
  err.name === "AccessError" &&
  "code" in err &&
  err.code === "upstream";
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
  // Every tool asks who may do it before it changes anything.
  if (isOutage(err))
    return {
      status: 502,
      error: "upstream",
      message:
        "Agent Access cannot be reached, so nothing was changed. Try again soon.",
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
const schemaOf = (input: z.ZodObject) =>
  z.toJSONSchema(input, { target: "draft-7", io: "input" });
const mimeType = "text/html;profile=mcp-app";
export async function mcp(request: Request, visit: Visit) {
  const { write, delegated } = visit.visitor;
  const offered = toolNames.filter(
    (name) => write || tools[name].contract.scope === "read",
  );
  const server = new Server(
    { name: "agent-kanban", version },
    { capabilities: { tools: {}, resources: {} } },
  );
  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: [{ uri, name: "Kanban project", mimeType }],
  }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({
    resourceTemplates: [],
  }));
  server.setRequestHandler(ReadResourceRequestSchema, ({ params }) => {
    if (params.uri !== uri)
      throw new McpError(ErrorCode.InvalidParams, "Unknown resource");
    const _meta = { ui: { csp: { connectDomains: [], resourceDomains: [] } } };
    return { contents: [{ uri, mimeType, text: panel, _meta }] };
  });
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: offered.map((name) => {
      const { description, contract, input, panel } = tools[name];
      return {
        name,
        description,
        inputSchema: { type: "object" as const, ...schemaOf(input) },
        annotations: { readOnlyHint: contract.scope === "read" },
        execution: { taskSupport: "forbidden" as const },
        _meta: {
          kit: contract,
          ...(panel ? { ui: { resourceUri: uri } } : {}),
        },
      };
    }),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const name = toolNames.find((each) => each === params.name);
      check(name, "Unknown tool", "missing");
      const { result, items } = await call(visit, name, params.arguments ?? {});
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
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
            failure.status < 500
              ? { refused: "request" }
              : failure.status === 500
                ? { unconfirmed: true }
                : {},
          error: { code: failure.error },
        },
        content: [{ type: "text", text: JSON.stringify(failure) }],
      };
    }
  });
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
