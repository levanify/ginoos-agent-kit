import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { glob, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const HERE = fileURLToPath(new URL("..", import.meta.url));
const TSC = fileURLToPath(new URL("../../../node_modules/.bin/tsc", import.meta.url));

/** The declarations of PGlite have errors in a program without `skipLibCheck`, and a product cannot repair them. */
test("The types of this package need no other package than Effect", async (t) => {
  const out = await mkdtemp(join(tmpdir(), "types-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  const options = ["-p", "tsconfig.build.json", "--emitDeclarationOnly", "--outDir", out];
  await promisify(execFile)(TSC, options, { cwd: HERE });
  const others = new Set<string>();
  let files = 0;
  for await (const file of glob("**/*.d.ts", { cwd: out })) {
    files++;
    const text = await readFile(join(out, file), "utf8");
    for (const [, from = ""] of text.matchAll(/(?:from |import\(|import )"([^"]+)"/g))
      if (!/^(\.|node:|effect(\/|$))/.test(from)) others.add(`${file}: ${from}`);
  }
  assert(files > 10);
  assert.deepEqual([...others], []);
});
