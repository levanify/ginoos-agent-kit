// End-to-end fixture. Only disposable accounts and loopback listeners belong here.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { serve } from "@hono/node-server";
import {
  World,
  organization,
  agentTokens,
  connectAgent,
  registerAgent,
  join as invite,
  idOf,
} from "../../agent-access-sdk/packages/core/test/support.ts";
import {
  createAccess,
  readConfig,
} from "../../agent-access-sdk/packages/core/src/index.ts";
import { createOutbound } from "../../agent-access-sdk/targets/node/src/outbound.ts";
import { authorize } from "./authorize.ts";
import { gateway } from "../src/server.ts";
import { exercise } from "./scenarios.ts";
const demo = process.argv.includes("--demo");
const videoDemo = demo && process.argv.includes("--video");
const quiet = (env: NodeJS.ProcessEnv) => gateway(env, () => {});
const dir = mkdtempSync(join(tmpdir(), "agent-kit-"));
const secret = randomBytes(24).toString("hex");
const docker = (args: string[]) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    env: { ...process.env, POSTGRES_PASSWORD: secret },
  }).trim();
const host = (port: number) => "http://127.0.0.1:" + port;
const access = host(19671),
  office = host(19672),
  sites = host(19673),
  kit = host(19674),
  video = host(19675);
const cleanup: (() => void)[] = [];
const interrupted = new Promise<void>((done) => {
  process.on("SIGINT", done);
  process.on("SIGTERM", done);
});
try {
  const world = await World.start({
    appOrigin: access,
    masterKey: randomBytes(32).toString("base64"),
    credits: false,
  });
  const alice = await world.operator(),
    org = await organization(alice);

  const roles: ("read" | "write")[] = ["read", "write"];
  const extended: ("read" | "write" | "publish")[] = [...roles, "publish"];
  const front = await world.project(
    "Agent Kit",
    videoDemo ? roles : extended,
    kit,
  );
  const files = videoDemo
    ? await world.project("Video", roles, video)
    : await world.project("Office", roles, office);
  const web = await world.project("Sites", extended, sites);
  const grants: {
    target: string;
    principals: string[];
    scopes: typeof extended;
  }[] = [
    { target: files.id, principals: ["organization:" + org], scopes: roles },
  ];
  world.config.kit = { gateway: front.id, grants };
  const listen = (port: number, handler: (r: Request) => Promise<Response>) => {
    const server = serve({
      overrideGlobalObjects: false,
      hostname: "127.0.0.1",
      port,
      fetch: handler,
    });
    cleanup.push(() => {
      server.close();
      if ("closeAllConnections" in server) server.closeAllConnections();
    });
  };
  const ownerKey = randomBytes(24).toString("hex");
  const config = readConfig(
    {
      APP_ORIGIN: access,
      OWNER_KEY: ownerKey,
      MASTER_KEY: world.config.masterKey,
      KIT_POLICY: JSON.stringify(world.config.kit),
    },
    { production: false },
  );
  assert.ok(config.kit);
  const accessServer = createAccess(
    {
      db: world.ports.db,
      now: () => new Date(),
      // Codex says who it is with a document on the web. The tests themselves need no network.
      outbound: demo
        ? createOutbound()
        : async () => new Response(null, { status: 403 }),
      defer: (work) =>
        void work.catch(() => console.error("Access background work failed")),
    },
    config,
  );
  listen(19671, async (req) => {
    if (new URL(req.url).origin !== access)
      return new Response(null, { status: 403 });
    return accessServer(req);
  });
  const env = (project: typeof front) => ({
    AGENT_ACCESS_URL: access,
    AGENT_ACCESS_ID: project.id,
    AGENT_ACCESS_SECRET: project.secret,
  });
  const settings = {
    ...env(front),
    KIT_ORIGIN: kit,
    ...(videoDemo
      ? { VIDEO_MCP: files.resource }
      : { KIT_SITES_PUBLISH: "1", OFFICE_MCP: files.resource }),
  };
  let handle = quiet(settings);
  listen(19674, (req) => handle(req));
  const start = async (
    cwd: string,
    command: string,
    args: string[],
    vars: NodeJS.ProcessEnv,
    origin: string,
  ) => {
    const child = spawn(command, args, {
      cwd,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...vars },
      stdio: ["ignore", "ignore", "inherit"],
    });
    cleanup.push(() => child.kill());
    for (let i = 0; i < 180; i++) {
      if (child.exitCode !== null) throw Error("Product stopped: " + cwd);
      try {
        if ((await fetch(origin + "/mcp", { method: "POST" })).status === 401)
          return;
      } catch {}
      await delay(350);
    }
    throw Error("Timed out starting " + cwd);
  };
  if (videoDemo) {
    await start(
      "../agent-video-sdk",
      process.execPath,
      ["src/main.ts"],
      {
        ...env(files),
        ORIGIN: video,
        PORT: "19675",
        DATABASE: join(dir, "video.sqlite"),
        PRODUCER_HEADLESS_SHELL_PATH:
          process.env.PRODUCER_HEADLESS_SHELL_PATH ?? process.env.CHROMIUM,
      },
      video,
    );
    console.log("Studio at " + video + "/studio");
  } else {
    const database = docker([
      "run",
      "--detach",
      "--rm",
      "-e",
      "POSTGRES_PASSWORD",
      "-e",
      "POSTGRES_USER=office_owner",
      "-e",
      "POSTGRES_DB=office",
      "-p",
      "127.0.0.1::5432",
      "postgres:16",
    ]);
    cleanup.push(() => docker(["rm", "-f", database]));
    const addr = docker(["port", database, "5432/tcp"]);
    const bun =
      process.env.BUN_BIN ??
      resolve("../agent-office-sdk/.local/coordination/runtime/bin/bun");
    await start(
      "../agent-office-sdk",
      bun,
      ["--no-env-file", "app/src/server/serve.ts"],
      {
        ...env(files),
        OFFICE_PORT: "19672",
        OFFICE_ADDRESS: office,
        OFFICE_FILES: join(dir, "files"),
        OFFICE_RECORD: join(dir, "record"),
        OFFICE_DATABASE: "postgres://office_owner@" + addr + "/office",
        OFFICE_DATABASE_PASSWORD: secret,
      },
      office,
    );
  }
  if (demo) {
    const path = join(dir, "owner-key");
    writeFileSync(path, ownerKey, { mode: 0o600 });
    console.log(
      `Temporary local ${videoDemo ? "Video" : "Office"} demo ready at ${front.resource}`,
    );
    console.log(
      "Choose “I run this server”. Read the temporary owner key from " + path,
    );
    console.log(
      "Use synthetic data only. Ctrl+C stops the demo and deletes its data.",
    );
    await interrupted;
  } else {
    const first = await authorize(front.resource, ownerKey);
    const bob = await invite(alice, org, {
      name: "Bob Pilot",
      email: "bob-pilot@example.com",
    });
    const connect = async (person: typeof alice, name: string) => {
      const client = await registerAgent(world, { client_name: name });
      const tokens = await connectAgent(person, front, org, undefined, client, [
        "*",
      ]);
      assert.ok(tokens.access_token);
      return tokens;
    };
    const second = await connect(alice, "Pilot B"),
      third = await connect(bob, "Colleague");
    const a = first,
      b = second.access_token,
      c = third.access_token;
    console.log("Office ready, two OAuth apps and two people");
    await exercise({
      a,
      b,
      c,
      endpoint: front.resource,
      alice,
      sites,
      office,
      bobId: await idOf(bob, files),
      org,
      async refresh() {
        handle = quiet(settings);
        assert.ok(second.refresh_token);
        const rotated = await agentTokens(world, second.client, {
          grant_type: "refresh_token",
          refresh_token: second.refresh_token,
          resource: front.resource,
        });
        assert.ok(rotated.access_token);
        return rotated.access_token;
      },
      setSites(state) {
        handle = quiet(
          state === "disabled"
            ? settings
            : { ...settings, SITES_MCP: web.resource },
        );
      },
      async enableSites() {
        await start(
          process.env.SITES_DIR ?? "../agent-sites-sdk",
          resolve(
            process.env.SITES_DIR ?? "../agent-sites-sdk",
            "targets/node/node_modules/.bin/tsx",
          ),
          ["targets/node/src/main.ts"],
          {
            ...env(web),
            PORT: "19673",
            APP_ORIGIN: sites,
            DATA_DIR: join(dir, "sites"),
            SITES_HOST: "localhost:19673",
          },
          sites,
        );
        config.kit!.grants.push({
          target: web.id,
          principals: ["member:" + org + ":" + (await idOf(alice, files))],
          scopes: extended,
        });
        handle = quiet({ ...settings, SITES_MCP: web.resource });
      },
      async revoke() {
        const who = await world.call(front, "agent", { token: a });
        await alice.submit("/agents", "remove", { id: who.agent.id });
      },
    });
  }
} finally {
  try {
    for (const stop of cleanup.reverse()) stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
