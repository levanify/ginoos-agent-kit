import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const BUSY = 5;

/**
 * Two processes that write one built-in database would destroy it. Gives what lets go of it.
 *
 * SQLite locks the file beside the folder with the operating system. So the lock ends with its process, however that
 * ends, and holds between containers that share a volume. Numbers of processes do not: each container has its own 1.
 */
export async function hold(folder: string): Promise<() => void> {
  const path = resolve(folder);
  await mkdir(dirname(path), { recursive: true });
  await mkdir(path, { recursive: true, mode: 0o700 });
  // It stays there. Removing it would let two processes lock two files of the same name.
  const lock = new DatabaseSync(`${path}.lock`);
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    if (!(error instanceof Error && "errcode" in error && error.errcode === BUSY)) throw error;
    throw new Error(
      `The database in ${path} is in use by another process. Stop that one first, or use a Postgres server to share it.`,
      { cause: error },
    );
  }
  return () => lock.close();
}
