/** catalogue.json lists all that others can use. The names here come from the code, so nothing new stays without a test. */

import { readFileSync } from "node:fs";
import { must } from "@agent-kit/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as client from "../src/client/index.js";
import * as effect from "../src/effect.js";
import * as server from "../src/server/index.js";
import { connectMcp, openApp, openTest, type App } from "./helpers.js";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const catalogue = JSON.parse(read("catalogue.json")) as Record<
  "tools" | "endpoints" | "functions" | "commands" | "panels",
  string[]
>;
const listed = (kind: keyof typeof catalogue) => catalogue[kind].toSorted();

let t: Awaited<ReturnType<typeof openTest>>;
let app: App;
beforeAll(async () => {
  t = await openTest();
  app = await openApp(t);
});
afterAll(() => t.close());

it("lists every tool, and every tool that opens a panel", async () => {
  const mcp = await connectMcp(
    app,
    (await (await t.person()).connect("chatgpt", { channel: "mcp" })).token,
  );
  const { tools } = await mcp.listTools();
  await mcp.close();
  expect(listed("tools")).toEqual(tools.map((x) => x.name).sort());
  expect(listed("panels")).toEqual(
    tools
      .filter((x) => x._meta?.["ui"])
      .map((x) => x.name)
      .sort(),
  );
});

it("lists every address", () => {
  // Agent Access answers these, and `app.use` does not say which they are.
  const access = [
    "GET /access/signin",
    "POST /access/signin",
    "POST /access/signout",
    "GET /.well-known/oauth-protected-resource/mcp",
  ];
  const served = app.app.routes
    .map((r) => `${r.method} ${r.path}`)
    .filter((r) => r !== "ALL /*" && r !== "ALL /v1/*");
  expect(listed("endpoints")).toEqual([...served, ...access].sort());
});

it("lists everything the package exports", () => {
  expect(Object.keys((JSON.parse(read("package.json")) as { exports: object }).exports)).toEqual([
    ".",
    "./client",
    "./server",
    "./effect",
    "./package.json",
  ]);
  expect(listed("functions")).toEqual(
    [
      ...Object.keys(client),
      ...Object.keys(server).map((name) => `server: ${name}`),
      ...Object.keys(effect).map((name) => `effect: ${name}`),
    ].sort(),
  );
});

it("lists every command", () => {
  // The first of some `case` lines in a row is the command, and the rest are other ways to write it.
  const source = read("src/cli.ts");
  const commands = [
    ...source
      .slice(source.indexOf("switch (command)"))
      .matchAll(/(?<!case "[^"]+":\n)^ {4}case "([^"]+)"/gm),
  ].map((m) => must(m[1]));
  expect(listed("commands")).toEqual([...commands, "hook"].sort());
});

it("the README installs the package of this version", () => {
  // `releases/latest` is the newest release of any product. Version 0.11.1 came out in the repository that Memory had before.
  const { version } = JSON.parse(read("package.json")) as { version: string };
  const release =
    version === "0.11.1"
      ? "agent-memory-sdk/releases/download/v0.11.1"
      : `ginoos-agent-kit/releases/download/memory-v${version}`;
  const addresses = [...read("README.md").matchAll(/https:\S+\.tgz/g)].map(([address]) => address);
  expect(addresses).toEqual([`https://github.com/levanify/${release}/agent-memory-sdk.tgz`]);
});
