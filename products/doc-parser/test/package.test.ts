import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import * as source from "../packages/client/src/index.ts";

const folder = mkdtempSync(join(tmpdir(), "doc-parser-"));
afterAll(() => rmSync(folder, { recursive: true }));
const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, { cwd: folder, encoding: "utf8" });

/** What a release attaches, unpacked in a folder that holds nothing else. */
it("the package works alone, with types, and needs nothing", () => {
  const client = new URL("../packages/client", import.meta.url).pathname;
  run("pnpm", "-C", client, "pack", "--pack-destination", folder);
  const [archive = ""] = readdirSync(folder);
  run("tar", "-xzf", archive);
  const files = readdirSync(join(folder, "package"), { recursive: true }).map(String).sort();
  expect(files).toEqual([
    "LICENSE",
    "dist",
    "dist/endings.d.ts",
    "dist/endings.js",
    "dist/index.d.ts",
    "dist/index.js",
    "package.json",
  ]);
  const manifest = JSON.parse(readFileSync(join(folder, "package/package.json"), "utf8"));
  expect(manifest).toMatchObject({ license: "Apache-2.0" });
  expect(manifest).not.toHaveProperty("dependencies");

  writeFileSync(
    join(folder, "user.mjs"),
    'import * as client from "./package/dist/index.js"; console.log(Object.keys(client).join());',
  );
  expect(run(process.execPath, "user.mjs").trim()).toBe(Object.keys(source).join());
  expect(readFileSync(join(folder, "package/dist/index.d.ts"), "utf8")).toContain(
    "export declare function docParser(options: DocParserOptions): DocParser;",
  );
});
