// Optional integration with Agent Access in the folder beside this one, no network or pre-existing identities.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readPeople } from "@agent-access/client";
import { createClient } from "../../src/client.ts";
import { createVideo, peopleOf } from "../../src/server.ts";

/** What this test uses of `packages/core/test/support.ts` in Agent Access. */
type Browser = { readonly signedIn?: never };
type Project = { id: string; secret: string; origin: string };
type Support = {
  World: {
    start(): Promise<{
      config: { appOrigin: string };
      fetch(url: string, init?: RequestInit): Promise<Response>;
      operator(): Promise<Browser>;
      project(name: string): Promise<Project>;
    }>;
  };
  organization(browser: Browser): Promise<string>;
  connectAgent(
    browser: Browser,
    project: Project,
    organization: string,
    scopes: string[],
  ): Promise<{ access_token: string }>;
};

const temp = await mkdtemp(join(tmpdir(), "video-access-"));
try {
  const support = join(temp, "support.mjs");
  const cwd = resolve(process.env.ACCESS_CHECKOUT || "../access");
  execFileSync(
    "node_modules/.bin/esbuild",
    [
      "packages/core/test/support.ts",
      "--platform=node",
      "--format=esm",
      "--bundle",
      "--outfile=" + support,
      "--banner:js=import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);",
    ],
    { cwd },
  );
  const { World, organization, connectAgent }: Support = await import(pathToFileURL(support).href);
  const world = await World.start();
  const browser = await world.operator();
  const org = await organization(browser);
  const project = await world.project("Video");
  const { origin } = project;
  const people = readPeople(
    {
      AGENT_ACCESS_URL: world.config.appOrigin,
      AGENT_ACCESS_ID: project.id,
      AGENT_ACCESS_SECRET: project.secret,
    },
    { ...peopleOf(origin), fetch: (url, init) => world.fetch(url.toString(), init) },
  );
  const { app, close } = await createVideo({ origin, people, database: "memory:" });
  try {
    const challenge = await app.request(origin + "/mcp", { method: "POST" });
    assert.equal(challenge.status, 401);
    assert.match(challenge.headers.get("www-authenticate") ?? "", /oauth-protected-resource/);
    const meta = await app.request(origin + "/.well-known/oauth-protected-resource/mcp");
    assert.equal((await meta.json()).resource, origin + "/mcp");
    const connect = async (scopes: string[]) => {
      const { access_token } = await connectAgent(browser, project, org, scopes);
      return createClient({
        origin,
        token: access_token,
        fetch: async (url, init) => app.request(url.toString(), init),
      });
    };
    const editor = await connect(["read", "write"]);
    const video = await editor.create({ title: "Access OAuth" });
    const viewer = await connect(["read"]);
    assert.equal((await viewer.read(video.id)).title, video.title);
    await assert.rejects(viewer.create(), { status: 403 });
    console.log(
      "Agent Access identity, OAuth resource discovery, consent and read-only access passed.",
    );
  } finally {
    await close();
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
