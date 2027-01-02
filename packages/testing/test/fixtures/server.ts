/**
 * A small product with everything that the failure tests try: notes, a right to write, a queue, and a program that it
 * starts. With a word in FAULT it makes one mistake, and a test sees that this is found.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { createServer, type IncomingMessage } from "node:http";
import pg from "pg";
import { STUBBORN } from "../../src/failures/index.ts";
import { ready } from "../../src/program.ts";

const fault = process.env.FAULT ?? "";
const url = process.env.DATABASE_URL ?? "";
const pool = new pg.Pool({ connectionString: url, max: 5 });
pool.on("error", () => {});
pool.on("connect", (client) => client.on("error", () => {}));
type Ask = (text: string, values?: unknown[]) => Promise<pg.QueryResult>;
const ask: Ask = (text, values) => pool.query(text, values);
/** All of it is saved, or nothing. */
async function together<A>(work: (ask: Ask) => Promise<A>): Promise<A> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    const answer = await work((text, values) => client.query(text, values));
    await client.query("COMMIT");
    return answer;
  } catch (error) {
    broken = error instanceof Error ? error : new Error("unknown");
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release(broken);
  }
}
/** What belongs together, if this server does not make that mistake. */
const inOne = <A>(mistake: string, work: (ask: Ask) => Promise<A>) =>
  fault === mistake ? work(ask) : together(work);

async function start() {
  const steps = [
    "CREATE TABLE IF NOT EXISTS notes(id serial PRIMARY KEY, home text, body text, change text)",
    // As in `@miso-agent-stack/database`, so the tests wait for what is in it.
    "CREATE TABLE IF NOT EXISTS agent_jobs(id serial PRIMARY KEY, home text, queue_name text, body text, state text DEFAULT 'created')",
    "CREATE TABLE IF NOT EXISTS sent(home text, body text)",
  ];
  if (fault === "starts without a lock") {
    const { rows } = await ask("SELECT to_regclass('notes') IS NULL AS is");
    await new Promise((done) => setTimeout(done, 2000));
    if (rows[0].is) for (const step of steps) await ask(step.replace("IF NOT EXISTS", ""));
  } else
    await together(async (ask) => {
      await ask("SELECT pg_advisory_xact_lock(7)");
      for (const step of steps) await ask(step);
    });
}

class Refused extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
interface Who {
  readonly home: string;
  readonly rights: readonly string[];
  readonly name: string;
}
const CALLERS: Readonly<Record<string, Who>> = {
  able: { home: "a", rights: ["read", "write"], name: "able" },
  reader: { home: "a", rights: ["read"], name: "reader" },
  writer: { home: "a", rights: ["write"], name: "writer" },
  nobody: { home: "a", rights: [], name: "nobody" },
  elsewhere: { home: "b", rights: ["read", "write"], name: "elsewhere" },
  losing: { home: "a", rights: ["read", "write"], name: "losing" },
};
const gone = new Set<string>();
/** With these, a right is kept in the database, and ends in the same queue that changes wait in. */
const givesTurns = fault === "gives turns" || fault === "looks at rights before its turn";
let turn: Promise<unknown> = Promise.resolve();
function inTurn<A>(work: () => Promise<A>): Promise<A> {
  if (!givesTurns) return work();
  const mine = turn.then(work, work);
  turn = mine;
  return mine;
}
const leaves = (ask: Ask) => ask("DELETE FROM sent WHERE home = 'rights' AND body = 'losing'");
const comes = (ask: Ask) => ask("INSERT INTO sent(home, body) VALUES('rights', 'losing')");
const isIn = async (ask: Ask, { name }: Who) => {
  const { rows } = await ask("SELECT 1 FROM sent WHERE home = 'rights' AND body = $1", [name]);
  if (name === "losing" && !rows[0]) throw new Refused("forbidden");
};
const isHere = ({ name }: Who) => {
  if (gone.has(name) && fault !== "forgets who left") throw new Refused("forbidden");
};

interface Input {
  readonly id: number;
  readonly text: string;
  readonly change: string;
}
interface Tool {
  readonly right: string;
  run(input: Input, who: Who, signal: AbortSignal): Promise<object>;
}
let isWarm = false;
/** Work from before that is done while the next action runs, once. */
let hasWorkLeft = fault === "has work left from before";
let hasMoreLeft = false;
let isSwapped = false;
const noteAt = async (ask: Ask, { id }: Input, who: Who, more = "") => {
  const isFree = fault === "knows no organizations";
  const home = isFree ? "" : " AND home = $2";
  const values = isFree ? [id] : [id, who.home];
  const { rows } = await ask(`SELECT body FROM notes WHERE id = $1${home}${more}`, values);
  if (!rows[0]) throw new Refused("not_found");
  const isLate = more !== "" && fault === "looks at rights before the change";
  if (fault !== "looks at rights too early" && !isLate) isHere(who);
  if (givesTurns && (more === "" || fault === "gives turns")) await isIn(ask, who);
  return String(rows[0].body);
};
const TOOLS: Readonly<Record<string, Tool>> = {
  list: {
    right: "read",
    async run(_, who) {
      const count = () => ask("SELECT count(*) FROM notes WHERE home = $1", [who.home]);
      // As when it asks both at once. Then either can come first.
      isSwapped = !isSwapped;
      if (isSwapped) await count();
      const { rows } = await ask("SELECT id, body FROM notes WHERE home = $1", [who.home]);
      if (!isSwapped) await count();
      if (fault === "asks for each row")
        for (const { id } of rows) await ask("SELECT 1 FROM notes WHERE id = $1", [id]);
      return { notes: rows };
    },
  },
  read: {
    right: "read",
    async run(input, who) {
      if (fault === "builds something at the first call" && !isWarm) await ask("SELECT 1");
      if (fault === "starts a program to read" && !isWarm)
        spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { stdio: "ignore" });
      isWarm = true;
      if (fault === "writes when it reads")
        await ask("UPDATE notes SET change = change WHERE id = $1", [input.id]);
      if (hasMoreLeft) await ask("SELECT 'left over'");
      hasMoreLeft = false;
      return { body: await noteAt(ask, input, who) };
    },
  },
  sent: {
    right: "read",
    async run({ text }, who) {
      const count = "SELECT count(*)::int AS n FROM sent WHERE home = $1 AND body = $2";
      const { rows } = await ask(count, [who.home, text]);
      return { times: rows[0].n };
    },
  },
  add: {
    right: fault === "forgets a right" ? "read" : "write",
    run: ({ text, change }, who, signal) =>
      inOne("saves a half", async (ask) => {
        if (fault !== "looks and then writes" && fault !== "saves a half")
          await ask("SELECT pg_advisory_xact_lock(hashtext($1))", [change]);
        const { rows } = await ask("SELECT id FROM notes WHERE change = $1", [change]);
        if (rows[0]) return { id: rows[0].id };
        const made = await ask(
          "INSERT INTO notes(home, body, change) VALUES($1, $2, $3) RETURNING id",
          [who.home, text, change],
        );
        if (fault === "saves a half") signal.throwIfAborted();
        const later = "INSERT INTO agent_jobs(home, queue_name, body) VALUES($1, 'good', $2)";
        await ask(later, [who.home, text]);
        hasMoreLeft = fault === "has work left from before";
        return { id: made.rows[0].id };
      }),
  },
  append: {
    right: "write",
    async run(input, who) {
      if (hasWorkLeft) await ask("SELECT 'left over'");
      hasWorkLeft = false;
      if (fault === "looks at rights before the change") {
        await ask("SELECT 1");
        isHere(who);
      }
      if (fault === "looks at rights before its turn") await isIn(ask, who);
      const change = async (ask: Ask) => {
        const lock = fault === "loses an update" ? "" : " FOR UPDATE";
        const body = await noteAt(ask, input, who, lock);
        const next = body.includes(input.text) ? body : `${body} ${input.text}`;
        await ask("UPDATE notes SET body = $2 WHERE id = $1", [input.id, next]);
        return { body: next };
      };
      return inTurn(() => inOne("loses an update", change));
    },
  },
  put: {
    right: "write",
    async run({ text, change }, who) {
      const later = "INSERT INTO agent_jobs(home, queue_name, body) VALUES($1, $2, $3)";
      await ask(later, [who.home, change, text]);
      return {};
    },
  },
  start_program: { right: "write", run: async () => startProgram() },
};
let child: ChildProcess | undefined;
async function startProgram() {
  child = spawn(process.execPath, [STUBBORN], { stdio: "ignore", detached: true });
  // Until it has a child of its own.
  await new Promise((done) => setTimeout(done, 1500));
  return {};
}

const doing = new Set<number>();
async function work() {
  if (fault === "does one after the other" && doing.size) return;
  const found = await ask(
    "SELECT id, home, queue_name AS what, body FROM agent_jobs WHERE state = 'created' ORDER BY id LIMIT 20",
  );
  for (const { id, home, what, body } of found.rows) {
    if (doing.has(id)) continue;
    doing.add(id);
    const job = async () => {
      if (what === "silent") await new Promise(() => {});
      if (what === "unreadable") throw new Error("unreadable");
      await inOne("does a job twice", async (ask) => {
        const taken =
          "SELECT id FROM agent_jobs WHERE id = $1 AND state = 'created' FOR UPDATE SKIP LOCKED";
        if (!(await ask(taken, [id])).rows.length) return;
        await ask("INSERT INTO sent(home, body) VALUES($1, $2)", [home, body]);
        await ask("UPDATE agent_jobs SET state = 'completed' WHERE id = $1", [id]);
      });
    };
    const done = job().then(
      () => doing.delete(id),
      () => void (what === "good" && doing.delete(id)),
    );
    if (fault === "does one after the other") await done;
  }
}

const bodyOf = async (request: IncomingMessage) => {
  let text = "";
  for await (const part of request.setEncoding("utf8")) text += part;
  return JSON.parse(text);
};
async function answer(request: IncomingMessage, signal: AbortSignal): Promise<object> {
  const { method, params } = await bodyOf(request);
  const who = CALLERS[request.headers.authorization?.replace("Bearer ", "") ?? ""];
  if (!who) throw new Refused("unauthorized");
  if (method === "tools/list")
    return {
      tools: Object.entries(TOOLS).map(([name, { right }]) => ({
        ...{ name, annotations: { readOnlyHint: right === "read" && name !== "add" } },
      })),
    };
  const tool = TOOLS[params.name];
  if (!tool) throw new Refused("not_found");
  if (!who.rights.includes(tool.right)) throw new Refused("forbidden");
  isHere(who);
  const { name, arguments: input } = params;
  const known = { id: 1, text: "", change: "" };
  if (Object.keys(input).some((field) => !(field in known))) throw new Refused("invalid");
  const structuredContent = await tool.run({ ...known, ...input }, who, signal);
  return { structuredContent, content: [{ type: "text", text: name }] };
}
const server = createServer((request, response) => {
  if (fault === "logs addresses") console.log(request.method, request.url);
  const away = new AbortController();
  response.on("close", () => away.abort());
  void answer(request, away.signal)
    .catch((error: unknown) => {
      const isRefused = error instanceof Refused;
      if (!isRefused && !(error instanceof SyntaxError))
        console.error(fault === "logs what people wrote" ? last : "It broke");
      const text = `Refused (${isRefused ? error.code : "internal"}): no`;
      const isUnsure = !isRefused && fault !== "says that it failed";
      return {
        ...{ isError: true, content: [{ type: "text", text }] },
        ...(isUnsure && { _meta: { kit: { unconfirmed: true } } }),
      };
    })
    .then((result) => response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result })));
});
/** What came last, for the server that writes everything down. */
let last = "";
server.on("request", (request: IncomingMessage) => {
  let all = "";
  request.on("data", (part) => {
    all += part;
    last = all;
  });
});

process.on("SIGTERM", () => {
  if (fault === "drops who waits") process.exit(0);
  if (fault !== "leaves a program behind" && child?.pid) process.kill(-child.pid, "SIGKILL");
  server.close(() => process.exit(0));
  if (fault === "waits for everybody") return;
  // Who sent half a request has no answer to wait for.
  setInterval(() => server.closeIdleConnections(), 50);
  setTimeout(() => process.exit(0), 3000);
});
start().then(
  () => {
    setInterval(() => work().catch(() => {}), 100);
    const as = (name: string) => ({ authorization: `Bearer ${name}` });
    const port = Number(process.env.PORT);
    server.listen(port, "127.0.0.1", () => {
      if (givesTurns) void comes(ask);
      // It tidies once after its start, and a test that came too early would take that for what it always does.
      const tidied = together(async (ask) => {
        await ask("SELECT pg_sleep(0.3)");
        await ask("DELETE FROM agent_jobs WHERE state = 'old'");
      });
      tidied.catch(() => {});
      ready({
        origin: `http://127.0.0.1:${port}`,
        callers: {
          ...{ able: as("able"), nobody: as("nobody"), losing: as("losing") },
          ...{ elsewhere: as("elsewhere"), without: { read: as("writer"), write: as("reader") } },
        },
        controls: givesTurns
          ? { leave: () => inTurn(() => leaves(ask)), come: () => comes(ask) }
          : { leave: () => gone.add("losing"), come: () => gone.delete("losing") },
      });
    });
  },
  (error: unknown) => {
    console.error("No database", fault === "logs the address of the database" ? url : error);
    process.exit(1);
  },
);
