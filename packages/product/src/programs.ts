/** Programs that a product starts, such as one that answers for a model. None of them goes on when nobody waits for it. */
import { type ChildProcessWithoutNullStreams, spawn, type SpawnOptions } from "node:child_process";

/** Windows has no groups of processes. */
const hasGroups = process.platform !== "win32";
/** Ends a group as soon as nobody can write to it any more, and so whatever ends the program that started it. */
const WATCH = 'read -r _; kill -s KILL -- "-$1"';

export interface Program {
  readonly child: ChildProcessWithoutNullStreams;
  /** Ends it, and all that it started. It may have been asked to end, and not have listened. */
  readonly kill: () => void;
}
/**
 * Starts a program without a shell. It is in a group of its own, so that what it starts ends with it. All of them end
 * with this program too, also when that is stopped with `kill -9` and can do nothing about it any more.
 */
export function startProgram(
  program: string,
  args: readonly string[],
  options: Pick<SpawnOptions, "cwd" | "env"> = {},
): Program {
  const child = spawn(program, args, {
    ...options,
    stdio: ["pipe", "pipe", "pipe"],
    detached: hasGroups,
  });
  const { pid } = child;
  const kill = () => {
    if (!hasGroups || pid === undefined) return void child.kill("SIGKILL");
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // It ended by itself.
    }
  };
  // It did not start, and then nothing closes either.
  if (pid === undefined) return { child, kill };
  const forget = hasGroups ? watch(pid) : () => {};
  process.once("exit", kill);
  child.once("close", () => {
    process.off("exit", kill);
    forget();
  });
  return { child, kill };
}

function watch(group: number): () => void {
  const watcher = spawn("/bin/sh", ["-c", WATCH, "sh", String(group)], {
    stdio: ["pipe", "ignore", "ignore"],
    // What is typed to end this program does not end it.
    detached: true,
  });
  // Without a shell, whoever stops this program has to do it in a way that it hears.
  watcher.on("error", () => {});
  watcher.stdin.on("error", () => {});
  watcher.unref();
  return () => void watcher.kill("SIGKILL");
}
