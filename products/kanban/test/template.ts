/** Making a built-in database takes seconds, and copying one a moment. So it is made once for all files of tests. */
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { Kanban } from "../src/index.ts";

declare module "vitest" {
  interface ProvidedContext {
    /** The folder of boards that are empty. */
    template: string;
  }
}
export default async function setup(project: TestProject): Promise<void> {
  const folder = join(tmpdir(), "template");
  await (await Kanban.open(folder)).close();
  project.provide("template", folder);
}
