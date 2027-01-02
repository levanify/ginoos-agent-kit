/** FFmpeg and FFprobe, and the folders that they work in. Nothing of it stays when the work ends, however it ends. */
import { execFile } from "node:child_process";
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

/** Runs a program to its end. One that is not wanted any more, or takes too long, is killed, and is gone when this ends. */
export const run = (
  program: "ffmpeg" | "ffprobe",
  args: readonly string[],
  longest: Duration.Input,
) =>
  Effect.callback<{ readonly stdout: string; readonly stderr: string }, ToolFailed>((resume) => {
    const child = execFile(program, args, { maxBuffer: 2 * 1024 * 1024 }, (cause, stdout, stderr) =>
      resume(
        cause
          ? Effect.fail(new ToolFailed({ tool: program, cause }))
          : Effect.succeed({ stdout, stderr }),
      ),
    );
    return Effect.callback<void>((gone) => {
      if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null)
        return gone(Effect.void);
      child.once("close", () => gone(Effect.void));
      child.kill("SIGKILL");
    });
  }).pipe(
    Effect.timeoutOrElse({
      duration: longest,
      orElse: () => Effect.fail(new ToolFailed({ tool: program, cause: "It took too long" })),
    }),
    Effect.withSpan("Programs.run", { attributes: { program } }),
  );
