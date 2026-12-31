import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

/** Folders that this process has open. */
const held = new Set<string>();

/** Two processes that write one built-in database would destroy it. Gives what lets go of it. */
export async function hold(folder: string): Promise<() => Promise<void>> {
  const path = resolve(folder);
  await mkdir(dirname(path), { recursive: true });
  await mkdir(path, { recursive: true, mode: 0o700 });
  const file = `${path}.lock`;
  for (;;) {
    try {
      await writeFile(file, String(process.pid), { flag: "wx" });
      held.add(path);
      return async () => {
        held.delete(path);
        await rm(file, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const holder = Number(await readFile(file, "utf8").catch(() => ""));
      // In a container that was killed and started again, the new process often has the number of the old one.
      if (holder === process.pid ? held.has(path) : holder > 0 && isRunning(holder))
        throw new Error(
          `The database in ${path} is in use by process ${holder}. Stop that one first, or use a Postgres server to share it.`,
          { cause: error },
        );
      await rm(file, { force: true });
    }
  }
}

function isRunning(id: number): boolean {
  try {
    process.kill(id, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
