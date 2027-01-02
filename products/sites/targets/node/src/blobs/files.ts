import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { attempt, type Blobs, fault, type LibraryFailed } from "@agent-sites/core";
import { Effect } from "effect";
import { Away, inTime, passing, told } from "./trouble.ts";

/** Files named by the hash of their key, so no key can point outside the folder. */
export function fileBlobs(root: string): Blobs["Service"] {
  const pathOf = (key: string) => {
    const hash = createHash("sha256").update(key).digest("hex");
    return join(root, hash.slice(0, 2), hash.slice(2));
  };
  const asked = <A>(what: string, work: Effect.Effect<A, LibraryFailed>) =>
    told(
      `the disk with ${root}`,
      inTime(`The disk, asked to ${what} a file,`, Effect.catchTag(work, "LibraryFailed", said)),
    );
  const remove = (path: string) => attempt(() => rm(path, { force: true }));
  return {
    put: (key, bytes) => {
      const path = pathOf(key);
      // Written whole, then renamed: a reader or a crash never sees half a file.
      const temporary = `${path}.${randomUUID()}.tmp`;
      const write = attempt((signal) =>
        writeFile(temporary, bytes, { flag: "wx", flush: true, signal }),
      ).pipe(
        Effect.andThen(attempt(() => rename(temporary, path))),
        // What kept the file from being written can hold this up too, so nobody waits long for it.
        Effect.onError(() =>
          Effect.interruptible(remove(temporary)).pipe(
            Effect.timeout("1 second"),
            Effect.ignore({ log: "Warn" }),
          ),
        ),
      );
      const folder = attempt(() => mkdir(dirname(path), { recursive: true }));
      return asked("write", Effect.andThen(folder, write));
    },
    get: (key) =>
      asked(
        "read",
        attempt((signal) => readFile(pathOf(key), { signal })).pipe(
          Effect.map((bytes) => new Uint8Array(bytes)),
          Effect.catchIf(
            ({ cause }) => cause instanceof Error && "code" in cause && cause.code === "ENOENT",
            () => Effect.succeed(null),
          ),
        ),
      ),
    delete: (keys) =>
      asked(
        "delete",
        Effect.forEach(keys, (key) => remove(pathOf(key)), { concurrency: 1, discard: true }),
      ),
  };
}

const said = (failed: LibraryFailed) => {
  const code = passing(failed.cause);
  return code ? new Away({ why: `The disk said ${code}.` }) : fault(failed);
};
