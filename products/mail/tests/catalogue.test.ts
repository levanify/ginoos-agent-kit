// catalogue.json lists what others can call. The names come from the code, so nothing can be added or
// lost without the list, and `pnpm standard` at the top checks that each names a test.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMail } from "../src/sdk.ts";
import { fake } from "./helpers.ts";
import { operation } from "./promised.ts";

const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const catalogue: Record<string, Record<string, string[]>> = read("catalogue.json");
const listed = (kind: string) => Object.keys(catalogue[kind] ?? {}).sort();

test("the catalogue has every endpoint", async () => {
  const { app } = await fake("gmail", () => new Response(), {
    google: { topic: "t", subscription: "s", serviceAccount: "a" },
    microsoft: true,
  });
  const routes = app.routes.flatMap(({ method, path }) =>
    path.endsWith("/:op")
      ? operation.options.map((op) => method + " " + path.replace(":op", op))
      : [method + " " + path],
  );
  assert.deepEqual(listed("endpoints"), routes.sort());
});

test("the catalogue has everything that the package exports, and every function of the client", async () => {
  const functions = (of: object): string[] =>
    Object.entries(of).flatMap(([name, value]) =>
      typeof value === "function" ? [name] : functions(value).map((inner) => name + "." + inner),
    );
  // Not a fixed path, because the types are checked before anything is built.
  const built = new URL("../dist/sdk.js", import.meta.url).href;
  const mail = createMail();
  const names = [
    ...Object.keys(await import(built)),
    ...functions(mail).filter((name) => name !== "account"),
    ...functions(mail.account("a")).map((name) => "account." + name),
  ];
  // Both clients are made from the same calls, so those are listed once.
  const forEffect = Object.keys(await import(new URL("../dist/client.js", import.meta.url).href));
  const all = [
    ...names.map((name) => "agent-mail-sdk " + name),
    ...forEffect.map((name) => "agent-mail-sdk/effect " + name),
  ];
  assert.deepEqual(listed("functions"), all.sort());
});

test("the catalogue has every command that is not for work on this repository", () => {
  const ours = ["bench", "build", "check", "dev", "format", "lint", "test", "typecheck"];
  // And the jobs of CI.
  ours.push("test:postgres", "test:package", "test:image", "test:nightly");
  const commands = Object.keys(read("package.json").scripts).filter((name) => !ours.includes(name));
  assert.deepEqual(listed("commands"), commands.map((name) => "pnpm " + name).sort());
});

test("every test runs, because nothing ends a file early", () => {
  // `--test-force-exit` ends a file at its first top-level await, and leaves out the tests behind it in silence.
  assert.doesNotMatch(
    read("package.json").scripts.test,
    /force-exit|only|skip-pattern|name-pattern/,
  );
});

test("there are no tools and no panels, because Mail stays outside Agent Kit", () => {
  assert.deepEqual(Object.keys(catalogue).sort(), ["commands", "endpoints", "functions"]);
});
