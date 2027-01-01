/** What the disk says no to, in its own words. */
import { readFile, writeFile } from "node:fs/promises";
import { Effect } from "effect";
import { codeOf, failed, reasonOf, usage } from "./errors.ts";

export const onDisk = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => failed(reasonOf(error)) });

/** Null when it is not there, or cannot be read. */
export const ifThere = <A>(work: () => Promise<A>) =>
  onDisk(work).pipe(Effect.catchTag("CliError", () => Effect.succeed(null)));

export const textIfThere = (path: string) => ifThere(() => readFile(path, "utf8"));

/** Never over a file that is there. */
export const writeNew = (path: string, bytes: Uint8Array) =>
  Effect.tryPromise({
    try: () => writeFile(path, bytes, { flag: "wx" }),
    catch: (error) =>
      codeOf(error) === "EEXIST"
        ? usage(`${path} exists already. Name another file.`)
        : failed(reasonOf(error)),
  });
