// The commands that others run: the server with its settings, and the package it is published as.

import assert from "node:assert/strict";
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { testDatabase } from "@agent-kit/database/testing";
import { test, type TestContext } from "vitest";
import { key } from "./helpers.ts";

const main = resolve("src/main.ts");
const running: ChildProcess[] = [];
const { version, scripts } = JSON.parse(readFileSync("package.json", "utf8"));
/** Ends a server as Docker does, and gives the code that it ended with. */
async function stop(child: ChildProcess) {
  if (child.exitCode !== null) return child.exitCode;
  child.kill();
  return ((await once(child, "exit")) as [number | null])[0];
}
/** An empty folder to run in, because a live server keeps its database where it was started. */
function folder(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "agent-mail-"));
  t.onTestFinished(async () => {
    await Promise.all(running.splice(0).map(stop));
    rmSync(path, { recursive: true, force: true });
  });
  return path;
}
const path = { PATH: process.env.PATH };
async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  return String(port);
}
/** Starts the server with these settings and no others, and waits until it says that it listens. */
async function started(cwd: string, env: Record<string, string>) {
  const PORT = await freePort();
  const child = spawn(process.execPath, [main], { cwd, env: { ...path, PORT, ...env } });
  running.push(child);
  let said = "",
    moved = "";
  child.stderr.on("data", (some) => (moved += String(some)));
  const listens = new Promise<void>((resolve) =>
    child.stdout.on("data", (some) => {
      said += String(some);
      if (said.includes("Agent Mail · ")) resolve();
    }),
  );
  const stopped = once(child, "exit").then(() =>
    assert.fail("The server stopped before it listened."),
  );
  await Promise.race([listens, stopped]);
  stopped.catch(() => {});
  const url = "http://127.0.0.1:" + PORT;
  const api = (cookie = "") =>
    fetch(url + "/api/overview", { headers: { "x-mail-client": "1", cookie } });
  return { said, moved, url, api, child };
}

const live = { OWNER_KEY: "owner-key-of-a-test", MAIL_KEY: Buffer.alloc(32, 1).toString("base64") };
const google = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };
const https = { ...live, MAIL_ORIGIN: "https://mail.example.com" };
const topic = { GMAIL_TOPIC: "t", GMAIL_SUBSCRIPTION: "s", GMAIL_PUSH_SERVICE_ACCOUNT: "a" };
test("start refuses settings that would be unsafe or half done, and names the setting", async (t) => {
  const refused: [RegExp, Record<string, string>][] = [
    [/both GOOGLE credentials/, google],
    [/both GOOGLE credentials/, { ...live, GOOGLE_CLIENT_ID: "id" }],
    [/both MICROSOFT credentials/, { ...live, MICROSOFT_CLIENT_SECRET: "secret" }],
    [/needs HTTPS/, { ...live, MAIL_ORIGIN: "http://mail.example.com" }],
    [/Set MAIL_KEY/, { OWNER_KEY: live.OWNER_KEY }],
    [/32-byte key/, { ...live, MAIL_KEY: "c2hvcnQ=" }],
    [/requires a subscription/, { ...https, GMAIL_TOPIC: "t" }],
    [/HTTPS for notifications/, { ...live, GRAPH_PUSH: "1" }],
    [/HTTPS for notifications/, { ...live, ...topic }],
  ];
  const cwd = folder(t);
  const refuses = async ([message, env]: [RegExp, Record<string, string>]) => {
    // The limit is for a server that starts after all.
    const options = { cwd, env: { ...path, PORT: "0", ...env }, timeout: 20000 };
    const run = promisify(execFile)(process.execPath, [main], options);
    await assert.rejects(
      run,
      (e: Error & { stderr: string }) => message.test(e.stderr),
      String(message),
    );
  };
  // A few at a time, or each waits for the others on a small computer.
  for (let i = 0; i < refused.length; i += 3)
    await Promise.all(refused.slice(i, i + 3).map(refuses));
});
test("start serves a private mailbox: closed without a sign-in, and stored for its user only", async (t) => {
  const cwd = folder(t);
  const { said, api } = await started(cwd, { ...live, ...google });
  assert.match(said, /^Agent Mail · private · http:\/\/localhost:\d+\n$/);
  assert.equal((await api()).status, 401);
  assert.equal(statSync(join(cwd, "data")).mode & 0o777, 0o700);
  assert.ok(existsSync(join(cwd, "data/mail.postgres")));
});
test("start moves the file of 0.1.0 once, keeps it, and later does without it", async (t) => {
  const cwd = folder(t),
    file = join(cwd, "data/mail.sqlite"),
    first = "tests/fixtures/first-database.db";
  mkdirSync(join(cwd, "data"));
  copyFileSync(first, file);
  const { url, remove } = await testDatabase();
  t.onTestFinished(remove);
  // With a server, `SQLITE_FILE` names the file.
  const settings = { ...live, MAIL_KEY: key.toString("base64") };
  const env = url === "memory:" ? settings : { ...settings, DATABASE_URL: url, SQLITE_FILE: file };
  const once = await started(cwd, env);
  assert.match(once.moved, /^Moved \d+ rows from .*mail\.sqlite to Postgres/);
  assert.equal(await stop(once.child), 0);
  assert.ok(readFileSync(file).equals(readFileSync(first)));
  rmSync(file);
  const again = await started(cwd, env);
  assert.equal(again.moved, "");
  assert.equal((await again.api()).status, 401);
  assert.equal(await stop(again.child), 0);
  assert.equal(existsSync(file + ".postgres"), url === "memory:");
  assert.ok(!existsSync(join(cwd, "data/mail.postgres")));
});
test("preview serves sample mail only, whatever else is set, and stores nothing", async (t) => {
  assert.match(scripts.preview, /MAIL_DEMO=1/);
  const cwd = folder(t);
  const { said, url, api } = await started(cwd, {
    ...live,
    ...google,
    MAIL_DEMO: "1",
    DATABASE_URL: "postgres://nobody@127.0.0.1:1/none",
  });
  assert.match(said, /demo/);
  const page = await fetch(url);
  const cookie = page.headers.get("set-cookie")?.split(";")[0];
  const { demo, accounts, providers } = (await (await api(cookie)).json()) as {
    demo: boolean;
    accounts: { demo: boolean }[];
    providers: string[];
  };
  assert.deepEqual([demo, accounts.map((a) => a.demo), providers], [true, [true, true], []]);
  assert.ok(!existsSync(join(cwd, "data")));
});
test("pack:sdk makes a package that another project can import and compile", (t) => {
  const cwd = folder(t);
  // `pnpm test` has already built what goes in.
  execFileSync(process.execPath, ["pack.mjs"], { stdio: "pipe" });
  const target = join(cwd, "node_modules/agent-mail-sdk");
  execFileSync("mkdir", ["-p", target]);
  execFileSync("tar", [
    "-xzf",
    "dist/agent-mail-sdk-" + version + ".tgz",
    "-C",
    target,
    "--strip-components=1",
  ]);
  const manifest = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
  assert.deepEqual(
    [manifest.version, manifest.license, manifest.dependencies],
    [version, "Apache-2.0", undefined],
  );
  for (const file of ["LICENSE", "README.md", "sdk.js", "sdk.d.ts"])
    assert.ok(existsSync(join(target, file)), file);
  writeFileSync(
    join(cwd, "use.mts"),
    `import { createMail, MailError, type Account } from 'agent-mail-sdk'
const mail = createMail({ baseUrl: 'http://x', fetch: async (url) => Response.json({ code: 'c', message: String(url) }, { status: 418 }) })
const accounts: Promise<Account[]> = mail.overview().then((o) => o.accounts)
await accounts.catch((e) => console.log(e instanceof MailError, e.code, e.status, e.message))
`,
  );
  const flags = [
    "--noEmit",
    "--strict",
    "--module",
    "nodenext",
    "--target",
    "esnext",
    "--types",
    "",
  ];
  execFileSync(resolve("node_modules/.bin/tsc"), [...flags, "use.mts"], { cwd, stdio: "pipe" });
  const said = execFileSync(process.execPath, ["use.mts"], { cwd, encoding: "utf8" });
  assert.equal(said, "true c 418 http://x/api/overview\n");
  // A project that has Effect already.
  symlinkSync(resolve("node_modules/effect"), join(cwd, "node_modules/effect"));
  writeFileSync(
    join(cwd, "effect.mts"),
    `import { Effect } from 'effect'
import { createMail, MailRefused, type Account } from 'agent-mail-sdk/effect'
const mail = createMail({ baseUrl: 'http://x', fetch: async (url) => Response.json({ code: 'c', message: String(url) }, { status: 418 }) })
const accounts: Effect.Effect<Account[], unknown> = Effect.map(mail.overview(), (o) => o.accounts)
Effect.runPromise(Effect.flip(accounts)).then((e) => console.log(e instanceof MailRefused && [e.code, e.status, e.message].join(' ')))
`,
  );
  execFileSync(resolve("node_modules/.bin/tsc"), [...flags, "--skipLibCheck", "effect.mts"], {
    cwd,
    stdio: "pipe",
  });
  const told = execFileSync(process.execPath, ["effect.mts"], { cwd, encoding: "utf8" });
  assert.equal(told, "c 418 http://x/api/overview\n");
});
