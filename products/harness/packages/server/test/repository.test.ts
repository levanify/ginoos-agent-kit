import { readFile } from "node:fs/promises";
import * as adapters from "@levanify/harness-adapters";
import * as client from "@levanify/harness-client";
import * as react from "@levanify/harness-client/react";
import * as core from "@levanify/harness-core";
import { expect, it } from "vitest";
import * as serverPackage from "../src/index.ts";
import { server } from "./support.ts";

/** What this product says of itself, compared with what the code offers. */

const root = new URL("../../../", import.meta.url);
const read = async (path: string) => JSON.parse(await readFile(new URL(path, root), "utf8"));

/** In one order on both sides, so that one that is there twice is seen. */
const sorted = (names: Iterable<string>) => [...names].sort((a, b) => (a < b ? -1 : 1));
const functionsOf = (name: string, module: object) =>
  Object.entries(module).flatMap(([key, value]) =>
    typeof value === "function" ? [`${name}: ${key}`] : [],
  );
/** What is only for whoever works on this product. */
const ours = [
  "build",
  "lint",
  "format",
  "standard",
  "bench",
  "test",
  "test:postgres",
  "test:failures",
  "test:package",
  "test:image",
  "test:sandbox",
  "nightly:random",
  "nightly:sandbox",
  "check",
];

it("lists in catalogue.json every endpoint, function and command, and nothing else", async () => {
  const catalogue = await read("catalogue.json");
  const listed = (kind: string) => sorted(catalogue[kind]);
  const endpoints = server.app.routes
    .filter(({ method }) => method !== "ALL")
    .map(({ method, path }) => `${method} ${path}`);
  expect(listed("endpoints")).toEqual(sorted(new Set(endpoints)));

  const functions = [
    ...functionsOf("harness-core", core),
    ...Object.getOwnPropertyNames(core.Engine.prototype)
      .filter((name) => name !== "constructor")
      .map((name) => `harness-core: Engine.${name}`),
    ...functionsOf("harness-adapters", adapters),
    ...functionsOf("harness-server", serverPackage),
    ...functionsOf("harness-client", client),
    ...functionsOf(
      "harness-client",
      client.createHarnessClient({ baseUrl: "http://localhost" }),
    ).map((name) => name.replace(": ", ": createHarnessClient().")),
    ...functionsOf("harness-client/react", react),
  ];
  expect(listed("functions")).toEqual(sorted(functions));

  const { scripts } = await read("package.json");
  const commands = Object.keys(scripts).filter((name) => !ours.includes(name));
  expect(listed("commands")).toEqual(sorted(commands.map((name) => `pnpm ${name}`)));
});

it("has one version, in every package, in what it tells the harnesses and in the changelog", async () => {
  const { version } = await read("package.json");
  for (const name of ["core", "harnesses", "server", "client"].map((name) => `packages/${name}`))
    expect((await read(`${name}/package.json`)).version, name).toBe(version);
  expect((await read("examples/chat/package.json")).version).toBe(version);
  const { client } = await import("../../harnesses/src/words.ts");
  expect(client.version).toBe(version);
  const changelog = await readFile(new URL("CHANGELOG.md", root), "utf8");
  // What comes next may stand above it.
  const [newest] = [...changelog.matchAll(/^# v(\d+\.\d+\.\d+)\b/gm)];
  expect(newest?.[1]).toBe(version);
});

it("names in the README the files that a release has", async () => {
  const readme = await readFile(new URL("README.md", root), "utf8");
  const packages = ["core", "harnesses", "server", "client"].map((name) => `packages/${name}`);
  const shared = ["../../packages/product", "../../packages/database", "../access/packages/client"];
  const files = [];
  for (const folder of [...packages, ...shared]) {
    const { name, version } = await read(`${folder}/package.json`);
    files.push(`${name.replace("@", "").replace("/", "-")}-${version}.tgz`);
  }
  const named = readme.matchAll(/file:files\/([^"]+)/g);
  expect(sorted(new Set([...named].map(([, file = ""]) => file)))).toEqual(sorted(files));
});
