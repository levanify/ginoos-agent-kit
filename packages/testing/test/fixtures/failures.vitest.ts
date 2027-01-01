import { describe, test } from "vitest";
import { failureTests } from "../../src/failures/index.ts";
import { tried } from "./tried.ts";

const wrong = { ...tried, env: { FAULT: "logs addresses" } };
const tests = [
  ...failureTests(tried).filter(({ name }) => /^(The failure|Bad)/.test(name)),
  ...failureTests(wrong).filter(({ name }) => name.startsWith("Secrets")),
];
describe("what goes wrong one day", { concurrent: true }, () => {
  for (const { name, options, run } of tests) test(name, options, run);
});
