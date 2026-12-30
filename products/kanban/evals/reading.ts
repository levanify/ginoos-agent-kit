/**
 * How much must an agent read to do a routine job on a board? What it reads costs time and money, and hides what matters.
 * A script does each job over MCP in the shortest way that the tools offer, so no model is needed, and a real agent
 * reads at least this much. The answer of each job is checked, and a wrong one ends the run. It uses only the released
 * server, so `pnpm bench --against v0.2.0` works.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

const { BENCH_OUT, BENCH_VERSION, BENCH_MACHINE, PATH } = process.env;
if (!BENCH_OUT) throw Error("Run it with `pnpm bench`");
const BOARDS = 10;
const SIZES = [30, 300, 1000];
const words =
  "invoice contract budget launch review pricing onboarding search report export import mobile billing login email".split(
    " ",
  );

/** The same seed gives the same boards. */
let seed = 7;
const roll = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const pick = <T>(list: readonly T[]): T => {
  const one = list[Math.floor(roll() * list.length)];
  if (one === undefined) throw Error("Nothing to pick from");
  return one;
};
const some = (most: number) => Math.floor(roll() * (most + 1));
const text = (count: number) =>
  Array.from({ length: count }, () => pick(words)).join(" ");
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const makeTask = (_: unknown, i: number) => ({
  type: "create",
  column: pick(["backlog", "todo", "doing", "review", "done", "done", "done"]),
  fields: {
    title: `${text(4)} ${i}`,
    // Many tasks are only a title.
    description: roll() < 0.4 ? "" : text(5 + some(95)),
    assignee: pick(["me", null, null]),
    priority: pick(["none", "low", "medium", "high", "urgent"]),
    due: roll() < 0.5 ? day(some(60) - 20) : null,
    labels: [pick(words)],
    checklist: Array.from({ length: some(4) }, () => ({
      title: text(3),
      done: roll() < 0.5,
    })),
  },
});
type Made = ReturnType<typeof makeTask>;

const folder = mkdtempSync(join(tmpdir(), "kanban-bench-"));
const port = await new Promise<number>((found) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const address = probe.address() as AddressInfo;
    probe.close(() => found(address.port));
  });
});
const origin = `http://localhost:${port}`;
const OWNER_KEY = "only-for-this-benchmark";
const server = spawn(process.execPath, [resolve("dist/server.js")], {
  cwd: folder,
  env: { PATH, PORT: `${port}`, OWNER_KEY, KANBAN_DB: "bench.sqlite" },
  stdio: ["ignore", "pipe", "inherit"],
});

const answer = z.object({
  result: z.object({
    isError: z.boolean().default(false),
    content: z.tuple([z.object({ text: z.string() })]),
  }),
});
const found = z.array(z.object({ id: z.string(), title: z.string() }));

try {
  await new Promise<void>((ready, failed) => {
    server.stdout.once("data", () => ready());
    server.once("exit", (code) => failed(Error(`The server ended: ${code}`)));
  });
  const signedIn = await fetch(`${origin}/access/signin`, {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ key: OWNER_KEY }),
    redirect: "manual",
  });
  const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
  const me = await fetch(`${origin}/api/me`, {
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json" },
    body: "{}",
  });
  const { connecting } = z
    .object({ connecting: z.object({ key: z.string() }) })
    .parse(await me.json());

  let used = { read: 0, calls: 0, ms: 0 };
  /** One call of the agent. It reads the whole answer. */
  const use = async <T>(name: string, args: object, shape: z.ZodType<T>) => {
    const start = performance.now();
    const response = await fetch(`${origin}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${connecting.key}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    const { result } = answer.parse(await response.json());
    const [{ text }] = result.content;
    assert(!result.isError, `${name}: ${text}`);
    used.ms += performance.now() - start;
    used.calls++;
    used.read += text.length;
    return shape.parse(JSON.parse(text));
  };
  let commits = 0;
  const commit = (project: string, revision: number, edits: object[]) =>
    use(
      "commit",
      {
        project,
        expectedRevision: revision,
        requestId: `request-${++commits}`,
        edits,
      },
      z.object({ revision: z.number() }),
    );

  type Job = (project: string, made: Made[]) => Promise<void>;
  const titleOf = (made: Made[]) => {
    const [task] = made.slice(9);
    assert(task);
    return task.fields.title;
  };
  // Those that write come last, because the others count what is there.
  const jobs: Record<string, Job> = {
    "what is overdue for me": async (project, made) => {
      const filter = { assignee: "me", overdue: true };
      const tasks = await use("search", { project, filter }, found);
      const right = made.filter(
        ({ column, fields: { assignee, due } }) =>
          assignee === "me" && due && due < day(0) && column !== "done",
      );
      assert.equal(tasks.length, right.length);
    },
    "find a task by its title": async (project, made) => {
      const filter = { text: titleOf(made) };
      const tasks = await use("search", { project, filter }, found);
      assert(tasks.some(({ title }) => title === filter.text));
    },
    "which tasks are in progress": async (project, made) => {
      const filter = { column: "doing" };
      const tasks = await use("search", { project, filter }, found);
      const right = made.filter(({ column }) => column === "doing");
      assert.equal(tasks.length, right.length);
    },
    "how is the project doing": async (project) => {
      await use("metrics", { project }, z.looseObject({}));
    },
    "read the whole project": async (project, made) => {
      const { tasks } = await use(
        "project",
        { project },
        z.object({ tasks: z.array(z.unknown()) }),
      );
      assert.equal(tasks.length, made.length);
    },
    "move a task": async (project, made) => {
      const filter = { text: titleOf(made) };
      const [first] = await use("search", { project, filter }, found);
      assert(first);
      const read = { project, task: first.id };
      const shape = z.object({
        revision: z.number(),
        task: z.object({ column: z.string() }),
      });
      const { revision } = await use("task", read, shape);
      const move = { type: "move", task: first.id, column: "review" };
      await commit(project, revision, [move]);
      const { task } = await use("task", read, shape);
      assert.equal(task.column, "review");
    },
    "give somebody a new task": async (project) => {
      const people = z.object({
        members: z.array(z.object({ id: z.string() })),
      });
      const { members } = await use("members", {}, people);
      const { projects } = await use(
        "projects",
        { text: project },
        z.object({ projects: z.array(z.object({ revision: z.number() })) }),
      );
      const [member, board] = [members[0], projects[0]];
      assert(member && board);
      const fields = { title: "Call the bank", assignee: member.id };
      await commit(project, board.revision, [{ type: "create", fields }]);
    },
  };

  const cases = [];
  for (const size of SIZES)
    for (let board = 1; board <= BOARDS; board++) {
      const project = `S${size}B${board}`;
      const made = Array.from({ length: size }, makeTask);
      await commit(project, 0, [{ type: "createProject", name: project }]);
      for (let at = 0; at < size; at += 100)
        await commit(project, 1 + at / 100, made.slice(at, at + 100));
      for (const [job, run] of Object.entries(jobs)) {
        used = { read: 0, calls: 0, ms: 0 };
        await run(project, made);
        cases.push({
          id: `${job}, ${project}`,
          group: `${job}, ${size} tasks`,
          from: project,
          values: { ...used, ms: Number(used.ms.toFixed(2)) },
        });
      }
    }
  const result = {
    benchmark: "reading",
    form: "synthetic",
    question: "How much must an agent read to do a routine job?",
    data: {
      source: "evals/reading.ts",
      version: "1, seed 7",
      licence: "Apache-2.0",
    },
    subject: { name: "agent-kanban-sdk", version: BENCH_VERSION },
    run: {
      command: "pnpm bench",
      machine: BENCH_MACHINE,
      at: new Date().toISOString(),
      model: null,
    },
    metrics: {
      read: { unit: "characters", better: "lower" },
      calls: { unit: "calls", better: "lower" },
      ms: { unit: "ms", better: "lower" },
    },
    main: "read",
    cases,
  };
  writeFileSync(BENCH_OUT, JSON.stringify(result));
} finally {
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
