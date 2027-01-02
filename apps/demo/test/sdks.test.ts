import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { afterAll, test } from "vitest";
import type { SdkId } from "../kit/src/folders.ts";
import { SHARED, sdkFolder } from "../kit/src/pins.ts";
import { getSdks } from "../kit/src/sdks.ts";
import { promised } from "./promised.ts";

const root = join(import.meta.dirname, "..");
const folder = mkdtempSync(join(tmpdir(), "sdks-"));
afterAll(() => rmSync(folder, { recursive: true }));
const checkout = join(folder, "work/agent-kit");
const gitIn = (cwd: string, ...args: string[]) => {
  const who = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
  const { status, stdout, stderr } = spawnSync("git", [...who, ...args], { cwd, encoding: "utf8" });
  assert.equal(status, 0, stderr);
  return stdout;
};
const git = (...args: string[]) => gitIn(checkout, ...args);
const get = async (from?: string, id: SdkId = "kit") => {
  const ready: string[] = [];
  const onReady = (id: string) => Effect.sync(() => void ready.push(id));
  await promised(
    getSdks(join(folder, "sdks"), [id], {
      ...{ tools: join(root, "node_modules/.bin"), from, onReady },
    }),
  );
  return ready;
};
const copied = (file: string) => join(folder, "sdks/agent-kit", file);

test("--from takes what is committed in a checkout, builds a copy, and leaves the checkout alone", async () => {
  mkdirSync(checkout, { recursive: true });
  git("init", "--quiet");
  writeFileSync(join(checkout, "package.json"), '{ "name": "kit", "private": true }\n');
  writeFileSync(join(checkout, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\nimporters:\n  .: {}\n");
  writeFileSync(join(checkout, "main.ts"), "first");
  writeFileSync(join(checkout, ".gitignore"), "node_modules/\n");
  git("add", ".");
  git("commit", "--quiet", "--message", "first");
  writeFileSync(join(checkout, "main.ts"), "not finished");
  assert.deepEqual(await get(join(folder, "work")), ["kit"]);
  assert.equal(readFileSync(copied("main.ts"), "utf8"), "first");
  assert.match(git("status", "--short"), /^ M main.ts\n$/);

  git("commit", "--quiet", "--all", "--message", "second");
  await get(join(folder, "work"));
  assert.equal(readFileSync(copied("main.ts"), "utf8"), "not finished");
});

test("what was interrupted is built again, and what is built is not", async () => {
  const marker = copied("node_modules/.agent-kit");
  const built = readFileSync(marker, "utf8");
  assert.equal(built, git("rev-parse", "HEAD").trim());
  const written = statSync(marker).mtimeMs;
  await get(join(folder, "work"));
  assert.equal(statSync(marker).mtimeMs, written);
  rmSync(marker);
  await get(join(folder, "work"));
  assert.equal(readFileSync(marker, "utf8"), built);
});

test("a version for another pnpm is installed over the one before", async () => {
  mkdirSync(join(checkout, "part"));
  writeFileSync(join(checkout, "part/package.json"), '{ "name": "part", "version": "1.0.0" }\n');
  writeFileSync(
    join(checkout, "package.json"),
    '{ "name": "kit", "private": true, "dependencies": { "part": "link:./part" } }\n',
  );
  const { status, stdout } = spawnSync(
    "pnpm",
    ["install", "--lockfile-only", "--ignore-workspace"],
    {
      ...{ cwd: checkout, encoding: "utf8" },
    },
  );
  assert.equal(status, 0, stdout);
  git("add", ".");
  git("commit", "--quiet", "--message", "third");
  // pnpm asks before it replaces the packages of another version of itself, and nobody is there to answer.
  writeFileSync(
    copied("node_modules/.modules.yaml"),
    JSON.stringify({ layoutVersion: 1, storeDir: "/another/store/v11", virtualStoreDir: ".pnpm" }),
  );
  await get(join(folder, "work"));
  assert.ok(existsSync(copied("node_modules/part/package.json")));
});

test("somebody's own change in the copy gives way to a new version, and is kept in the stash", async () => {
  writeFileSync(copied("main.ts"), "mine");
  writeFileSync(join(checkout, "main.ts"), "fourth");
  git("commit", "--quiet", "--all", "--message", "fourth");
  await get(join(folder, "work"));
  assert.equal(readFileSync(copied("main.ts"), "utf8"), "fourth");
  const { stdout } = spawnSync("git", ["stash", "show", "--patch"], {
    ...{ cwd: join(folder, "sdks/agent-kit"), encoding: "utf8" },
  });
  assert.match(stdout, /\+mine/);
});

test("of the repository of all products only the wanted one arrives, and is built with what they share", async () => {
  const all = join(folder, "work", SHARED);
  const put = (file: string, text: unknown) => {
    mkdirSync(dirname(join(all, file)), { recursive: true });
    writeFileSync(join(all, file), typeof text === "string" ? text : JSON.stringify(text));
  };
  const build = (from: string) =>
    `node -e "require('fs').cpSync('${from}', 'built', { recursive: true })"`;
  put("pnpm-workspace.yaml", "packages: [packages/*, products/*]\n");
  put("package.json", {
    ...{ name: "all", private: true },
    scripts: { prepare: "pnpm --filter ./packages/* run build" },
  });
  put("packages/shared/package.json", { name: "shared", scripts: { build: build("source") } });
  put("packages/shared/source", "what they share");
  for (const id of ["crm", "kanban"])
    put(`products/${id}/package.json`, {
      ...{ name: id, scripts: { build: build("node_modules/shared/built") } },
      dependencies: { shared: "workspace:*" },
    });
  put(".gitignore", "node_modules/\nbuilt\n");
  const { status, stdout } = spawnSync("pnpm", ["install", "--lockfile-only"], {
    ...{ cwd: all, encoding: "utf8" },
  });
  assert.equal(status, 0, stdout);
  gitIn(all, "init", "--quiet");
  gitIn(all, "add", ".");
  gitIn(all, "commit", "--quiet", "--message", "first");
  // Of a version before, when CRM had a repository for itself.
  const before = join(folder, "sdks/agent-crm-sdk/main.ts");
  mkdirSync(dirname(before), { recursive: true });
  writeFileSync(before, "old");

  assert.deepEqual(await get(join(folder, "work"), "crm"), ["crm"]);
  const sdks = join(folder, "sdks");
  assert.equal(readFileSync(sdkFolder(sdks, "crm", "built"), "utf8"), "what they share");
  assert.deepEqual(readdirSync(join(sdks, "crm/products")), ["crm"]);
  assert.equal(readFileSync(before, "utf8"), "old");

  put("packages/shared/source", "something newer");
  gitIn(all, "commit", "--quiet", "--all", "--message", "second");
  await get(join(folder, "work"), "crm");
  assert.equal(readFileSync(sdkFolder(sdks, "crm", "built"), "utf8"), "something newer");
});

test("a checkout that is not there is said, and not passed over", async () => {
  await assert.rejects(get(join(folder, "nowhere")), /git fetch/);
});
