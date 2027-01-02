/** Making a built-in database takes seconds, and loading a copy of one a moment. So it is made once for all files of tests. */
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "@miso-agent-stack/database";
import type { TestProject } from "vitest/node";
import { MIGRATIONS } from "../src/migrations.ts";

declare module "vitest" {
  interface ProvidedContext {
    /** The file with an empty CRM. */
    template: string;
  }
}
export default async function setup(project: TestProject): Promise<void> {
  const file = join(tmpdir(), "template.tar");
  const db = await openDatabase({ url: "memory:", name: "crm", migrations: MIGRATIONS });
  await writeFile(file, await (await db.copy()).bytes());
  await db.close();
  project.provide("template", file);
}
