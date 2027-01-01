import { Schema } from "effect";
import { expect, test } from "vitest";
import { signedIn } from "./answers.ts";

test("a server that names no limit for files takes them all", () => {
  const { mostInFile } = Schema.decodeUnknownSync(signedIn)({
    person: { id: "user_ann", name: "Ann" },
  });
  expect(mostInFile).toBeGreaterThan(1e12);
});
