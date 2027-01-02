/** What keeps a memory private, and what neither the compiler nor the linter sees. The message says what to do instead. */

import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const code = (folder: string) =>
  readdirSync(new URL(folder, root), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(ts|js)$/.test(f))
    .map((f) => ({
      file: `${folder}${f}`,
      text: readFileSync(new URL(`${folder}${f}`, root), "utf8"),
    }));
const having = (folder: string, pattern: RegExp) =>
  code(folder)
    .filter((f) => pattern.test(f.text))
    .map((f) => f.file)
    .sort();

it("few places see everybody", () => {
  // `query` does not compile outside of asUser().
  expect(
    having("src/", /\badmin\.query\b/),
    "Use query() inside asUser(): the database then shows it one memory only.",
  ).toEqual([
    "src/core/connections.ts",
    "src/core/db.ts",
    "src/core/distill.ts",
    "src/core/muting.ts",
    "src/core/service.ts",
    "src/server/api.ts",
  ]);
});

it("the server logs nothing that others wrote", () => {
  const files = [
    ...code("src/core/"),
    ...code("src/server/"),
    ...code("src/").filter(({ file }) => file.split("/").length === 2),
  ];
  // Everything goes through logTo(), which writes our own words, and of an error no more than forLog() allows. The reranker is a process of its own.
  expect(
    files
      .filter(({ text }) => /console\.|process\.std(?:out|err)|Logger\./.test(text))
      .map(({ file }) => file)
      .sort(),
    "Use Effect.log, and give it the cause of what failed: logTo() in core/problem.ts leaves out what it says.",
  ).toEqual([
    "src/cli.ts",
    "src/core/cross-encoder-process.ts",
    "src/core/problem.ts",
    "src/server/main.ts",
  ]);
  // A program that has memory inside may have a logger of its own, which writes a cause as it is.
  expect(
    code("src/")
      .filter(
        ({ file, text }) =>
          file !== "src/core/problem.ts" && /Effect\.log\w*\([^;]*\bcause\)/.test(text),
      )
      .map(({ file }) => file),
    "Use logFailure() from core/problem.ts.",
  ).toEqual([]);
});

it("the dashboard never turns text into markup", () => {
  expect(
    having("web/", /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/),
    "Use h() from web/js/markup.ts: what somebody remembered is always text.",
  ).toEqual([]);
  expect(
    having("web/", /\b(?:createElement|setAttribute|DOMParser|createContextualFragment|srcdoc)\b/),
    "Return markup from h(). Only draw.ts makes elements of it.",
  ).toEqual(["web/js/draw.ts"]);
});
