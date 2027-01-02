/** Making a built-in database takes seconds, and loading a copy of one a moment. So it is made once for all files of tests. */
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { openStore } from "./store.ts";

declare module "vitest" {
  interface ProvidedContext {
    /** The file with an empty database. Blank on a server. */
    template: string;
  }
}
export default async function setup(project: TestProject): Promise<void> {
  const file = process.env.TEST_DATABASE_URL ? "" : join(tmpdir(), "template.tar");
  if (file !== "") {
    const db = await openStore({ url: "memory:" });
    await writeFile(file, await (await db.copy()).bytes());
    await db.close();
  }
  project.provide("template", file);
}
