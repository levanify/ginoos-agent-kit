/** Starts the program of a product as a process of its own, ends it in every way, and finds what it leaves behind. */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { atEnd, type Ending } from "./ending.ts";
import { freePort, isFree } from "./ports.ts";
import type { Ready } from "./program.ts";

/** Every process that a program starts has it in its environment, also one that leaves its group. */
const MARK = "AGENT_KIT_RUN";
const LONGEST_START = 60_000;
const TRIES = 3;

export interface Running {
  readonly about: Omit<Ready, "controls">;
  readonly port: number;
  /** All that it wrote to both of its outputs. */
  output(): string;
  /** Asks a control of the test program, and waits until it is done. */
  tell(control: string): Promise<void>;
  /** Asks it to stop, as a host does. */
  stop(): void;
  /** Ends it at once, and not what it started. */
  kill(): void;
  /** How it ended, once it has: its code, or the signal. */
  readonly ended: Promise<number | string>;
  hasEnded(): boolean;
  /** The processes that are still there: itself, and all that it started. */
  left(): number[];
}
export interface Starting {
  readonly file: URL;
  readonly env?: Readonly<Record<string, string>>;
  /** For `DATABASE_URL`. */
  readonly database: string;
}

/** The processes with this mark. */
function marked(run: string): number[] {
  const mark = `${MARK}=${run}`;
  if (process.platform !== "linux") {
    const all = execFileSync("ps", ["-A", "-E", "-o", "pid=,command="], { encoding: "utf8" });
    const lines = all.split("\n").filter((line) => line.includes(mark));
    return lines.map((line) => Number.parseInt(line, 10));
  }
  return readdirSync("/proc").flatMap((id) => {
    if (!/^\d+$/.test(id)) return [];
    try {
      const isOurs = readFileSync(`/proc/${id}/environ`, "latin1").split("\0").includes(mark);
      // One that has ended and that nobody asked about is no program any more.
      const isAlive = !/^State:\s+Z/m.test(readFileSync(`/proc/${id}/status`, "latin1"));
      return isOurs && isAlive ? [Number(id)] : [];
    } catch {
      // It ended, or belongs to somebody else.
      return [];
    }
  });
}
function end(child: ChildProcess, run: string) {
  child.kill("SIGKILL");
  for (const id of marked(run))
    try {
      process.kill(id, "SIGKILL");
    } catch {
      // It was faster.
    }
}

/** Another program can take the port before this one listens on it. That is no fault of the product. */
export async function started(t: Ending, starting: Starting): Promise<Running> {
  for (let tries = 1; ; tries++)
    try {
      return await startedOnce(t, starting);
    } catch (error) {
      // Whoever took it may be gone already, and a product may say it in its own words.
      const isTaken =
        error instanceof NotStarted &&
        (error.output.includes("EADDRINUSE") || !(await isFree(error.port)));
      if (!isTaken || tries === TRIES) throw error;
    }
}
async function startedOnce(t: Ending, starting: Starting): Promise<Running> {
  const { file, env = {}, database } = starting;
  const run = crypto.randomUUID();
  const port = await freePort();
  // In a test of Node's runner, a program that says so would report to it.
  const { NODE_TEST_CONTEXT: _, ...usual } = process.env;
  const child = spawn(process.execPath, [fileURLToPath(file)], {
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...{ ...usual, HOST: "127.0.0.1", PORT: String(port), DATABASE_URL: database },
      ...{ ...env, [MARK]: run },
    },
  });
  let output = "";
  let isOver = false;
  for (const stream of [child.stdout, child.stderr])
    stream?.setEncoding("utf8").on("data", (text: string) => {
      output += text;
    });
  // Not "close", which waits for every program that still has its outputs.
  const ended = once(child, "exit").then(([code, signal]: (number | string)[]) => {
    isOver = true;
    return code ?? signal ?? "gone";
  });
  atEnd(t, () => end(child, run));

  const about = await new Promise<Running["about"]>((done, fail) => {
    const late = setTimeout(
      () => fail(new Error(`The test program did not call \`ready\` in time.\n${output}`)),
      LONGEST_START,
    );
    child.on("message", (said: { ready?: Running["about"] }) => {
      if (said.ready) done(said.ready);
      clearTimeout(late);
    });
    ended.then((how) => {
      clearTimeout(late);
      fail(new NotStarted(how, output, port));
    }, fail);
  });
  return {
    ...{ about, port, ended },
    output: () => output,
    hasEnded: () => isOver,
    stop: () => void child.kill("SIGTERM"),
    kill: () => void child.kill("SIGKILL"),
    left: () => marked(run),
    tell: (control) =>
      new Promise((done, fail) => {
        const hear = (said: { done?: string; wrong?: string }) => {
          if (said.done !== control) return;
          child.off("message", hear);
          if (said.wrong) fail(new Error(said.wrong));
          else done();
        };
        child.on("message", hear).send(control);
      }),
  };
}
/** It ended before it was ready. */
export class NotStarted extends Error {
  readonly output: string;
  readonly port: number;
  constructor(how: number | string, output: string, port: number) {
    super(`The test program ended with ${how} before it called \`ready\`.\n${output}`);
    this.output = output;
    this.port = port;
  }
}
