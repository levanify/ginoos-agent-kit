/** The commands that show a change at work have to work themselves. tests/browser has the one with a picture. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { atEnd } from "@agent-kit/testing";
import { test } from "vitest";
import { must } from "./support.ts";

const attempt = (...args: string[]) =>
  JSON.parse(
    execFileSync("node", ["scripts/try.ts", ...args], { encoding: "utf8", stdio: "pipe" }),
  );

test("pnpm try calls a tool as different people", () => {
  assert.equal(attempt("read_note", "--as", "viewer")._meta.kit.writable, false);
  assert.equal(
    attempt("edit_note", '{"revision":1,"title":"New"}', "--as", "editor").structuredContent.title,
    "New",
  );
  assert.match(
    attempt("add_to_note", '{"text":"No"}', "--as", "viewer").content[0].text,
    /not_allowed/,
  );
  assert.match(attempt("read_note", "--as", "stranger").content[0].text, /not_found/);
});

test("pnpm try starts a server, and an address signs somebody in", async (t) => {
  const child = spawn("node", ["scripts/try.ts"], { stdio: ["ignore", "pipe", "inherit"] });
  atEnd(t, () => child.kill());
  let printed = "";
  for await (const part of child.stdout) {
    printed += part;
    if (printed.includes("Ctrl+C")) break;
  }
  const answer = await fetch(must(/http\S+\/as\/viewer/.exec(printed))[0], { redirect: "manual" });
  const cookie = must(answer.headers.get("set-cookie"));
  const me = await fetch(new URL("/api/me", answer.url), { headers: { cookie } });
  assert.equal((await me.json()).name, "Vic Viewer");
});
