import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import * as effects from "../packages/client/src/effect.ts";
import * as promises from "../packages/client/src/index.ts";

const folder = mkdtempSync(join(tmpdir(), "doc-parser-"));
afterAll(() => rmSync(folder, { recursive: true }));
const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, { cwd: folder, encoding: "utf8" });

/** What a release attaches, unpacked in a folder that holds nothing else. */
it("the package works with Effect alone, with types, in both forms", () => {
  const client = new URL("../packages/client", import.meta.url).pathname;
  run("pnpm", "-C", client, "pack", "--pack-destination", folder);
  const [archive = ""] = readdirSync(folder);
  run("tar", "-xzf", archive);
  const files = readdirSync(join(folder, "package"), { recursive: true }).map(String).sort();
  const modules = "answers effect endings failures index requests service settings".split(" ");
  expect(files).toEqual([
    "LICENSE",
    "dist",
    ...modules.flatMap((name) => [`dist/${name}.d.ts`, `dist/${name}.js`]),
    "package.json",
  ]);
  const manifest = JSON.parse(readFileSync(join(folder, "package/package.json"), "utf8"));
  expect(manifest).toMatchObject({ license: "Apache-2.0", peerDependencies: { effect: "4.2.3" } });
  expect(manifest).not.toHaveProperty("dependencies");

  // As a product has them: the package beside the only thing that it needs.
  mkdirSync(join(folder, "node_modules/@agent-doc-parser"), { recursive: true });
  renameSync(join(folder, "package"), join(folder, "node_modules/@agent-doc-parser/client"));
  const effect = realpathSync(new URL("../node_modules/effect", import.meta.url));
  symlinkSync(effect, join(folder, "node_modules/effect"));
  for (const [entry, exports] of Object.entries({ "": promises, "/effect": effects })) {
    writeFileSync(
      join(folder, "user.mjs"),
      `import * as client from "@agent-doc-parser/client${entry}"; console.log(Object.keys(client).join());`,
    );
    expect(run(process.execPath, "user.mjs").trim().split(",").sort()).toEqual(
      Object.keys(exports).sort(),
    );
  }
  expect(
    readFileSync(join(folder, "node_modules/@agent-doc-parser/client/dist/index.d.ts"), "utf8"),
  ).toContain("export declare function docParser(options: DocParserOptions): DocParser;");
});
