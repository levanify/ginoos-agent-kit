/** What a release contains, in an empty folder and without what only development needs. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { type AddressInfo, connect, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import manifest from "../package.json" with { type: "json" };
import { product } from "../src/product.ts";
import { must } from "./support.ts";

test("the package starts alone with an owner key, stops when asked, and keeps what was saved", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "package-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  execFileSync("pnpm", ["pack", "--pack-destination", folder], { stdio: "pipe" });
  execFileSync("tar", ["-xzf", must(readdirSync(folder)[0]), "--strip-components", "1"], { cwd: folder });
  cpSync("pnpm-lock.yaml", join(folder, "pnpm-lock.yaml"));
  execFileSync("pnpm", ["install", "--prod", "--frozen-lockfile", "--offline"], {
    cwd: folder,
    stdio: "pipe",
  });
  assert.ok(
    !("exports" in manifest),
    "Node runs no TypeScript below node_modules. Compile what others import, and import each entry here.",
  );
  const probe = createNetServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  const origin = `http://127.0.0.1:${port}`;
  const OWNER_KEY = "a long owner key";
  const env = {
    PATH: process.env.PATH,
    OWNER_KEY,
    ORIGIN: origin,
    PORT: `${port}`,
    DATABASE: join(folder, "new/db"),
  };
  async function during(work: (cookie: string) => Promise<void>) {
    const child = spawn(process.execPath, ["src/main.ts"], {
      cwd: folder,
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => child.kill("SIGKILL"));
    const [line] = await once(child.stdout, "data");
    assert.match(String(line), new RegExp(`${product.title} is at ${origin}`));
    const signIn = { method: "POST", headers: { origin }, body: new URLSearchParams({ key: OWNER_KEY }) };
    const answer = await fetch(`${origin}/access/signin`, { ...signIn, redirect: "manual" });
    await work(answer.headers.getSetCookie().join("; "));
    child.kill("SIGTERM");
    assert.deepEqual(await once(child, "exit"), [0, null]);
  }
  const notes = `${origin}/api/home/notes`;
  await during(async (cookie) => {
    assert.equal((await fetch(notes, { method: "POST", headers: { origin, cookie } })).status, 200);
  });
  await during(async (cookie) => {
    const { notes: found } = await (await fetch(notes, { headers: { cookie } })).json();
    assert.equal(found.length, 1);
    // Whoever sends half a request and then nothing must not keep the server from stopping.
    const half = connect(port, "127.0.0.1").on("error", () => {});
    t.after(() => half.destroy());
    await once(half, "connect");
    half.write("POST /mcp HTTP/1.1\r\nHost: local");
    // The next answer comes after the server has read that.
    await fetch(`${origin}/healthz`);
  });
});
