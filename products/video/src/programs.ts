/** FFmpeg and FFprobe, and the folders that they work in. Nothing of it stays when the work ends, however it ends. */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Duration, Effect } from "effect";
import { ToolFailed } from "./errors.ts";

/** What a promise of the disk or a library gives. */
export const using = <A>(tool: string, work: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (cause) => new ToolFailed({ tool, cause }) });

export const read = (path: string | URL) => using("disk", (signal) => readFile(path, { signal }));
export const write = (path: string, bytes: Uint8Array) =>
  using("disk", (signal) => writeFile(path, bytes, { signal }));

/** A folder for as long as the scope lives. */
export const folder = (prefix: string) =>
  Effect.acquireRelease(
    using("disk", () => mkdtemp(join(tmpdir(), prefix))),
    (path) =>
      using("disk", () => rm(path, { recursive: true, force: true })).pipe(
        Effect.catchTag("ToolFailed", (error) =>
          Effect.logWarning("A temporary folder stays", error),
        ),
      ),
  );

/** A program that says more than this is broken. */
const MOST = 2 * 1024 * 1024;
/** A program has a group of its own, so that what it started ends with it. Windows has no such groups. */
const hasGroups = process.platform !== "win32";
/** What ends the programs that run now. A server that stops in the middle of one leaves nothing behind. */
const running = new Set<() => void>();
const killAll = () => {
  for (const kill of running) kill();
};

/** Runs a program to its end. One that is not wanted any more, or takes too long, is killed, and is gone when this ends. */
export const run = (
  program: "ffmpeg" | "ffprobe",
  args: readonly string[],
  longest: Duration.Input,
) =>
  Effect.callback<{ readonly stdout: string; readonly stderr: string }, ToolFailed>((resume) => {
    const failed = (cause: unknown) =>
      resume(Effect.fail(new ToolFailed({ tool: program, cause })));
    const child = spawn(program, args, { detached: hasGroups, stdio: ["ignore", "pipe", "pipe"] });
    const kill = () => {
      if (child.pid === undefined) return;
      try {
        process.kill(hasGroups ? -child.pid : child.pid, "SIGKILL");
      } catch {
        // It ended by itself.
      }
    };
    if (!running.size) process.on("exit", killAll);
    running.add(kill);
    const said = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"] as const)
      child[name].setEncoding("utf8").on("data", (text: string) => {
        said[name] += text;
        if (said[name].length > MOST) kill();
      });
    const end = () => {
      running.delete(kill);
      if (!running.size) process.off("exit", killAll);
    };
    child.once("error", (error) => {
      // It did not start, and then it may not close either.
      if (child.pid === undefined) end();
      failed(error);
    });
    child.once("close", (code, signal) => {
      end();
      if (code === 0) resume(Effect.succeed(said));
      else failed(`It ended with ${code ?? signal}. ${said.stderr}`);
    });
    return Effect.callback<void>((gone) => {
      if (!running.has(kill)) return gone(Effect.void);
      child.once("close", () => gone(Effect.void));
      kill();
    });
  }).pipe(
    Effect.timeoutOrElse({
      duration: longest,
      orElse: () => Effect.fail(new ToolFailed({ tool: program, cause: "It took too long" })),
    }),
    Effect.withSpan("Programs.run", { attributes: { program } }),
  );
