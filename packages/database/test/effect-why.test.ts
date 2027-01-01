/** What the log says of something that failed: names and places of the program, and no words of anybody. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Cause, Data } from "effect";
import { StorageUnavailable } from "../src/effect/files.ts";
import { whyOf } from "../src/effect/why.ts";

const words = "I live\n    at home with Ann\n    at Ann (file:///home/ann.txt:1:2)";
class Lost extends Data.TaggedError("Lost")<{ readonly message: string }> {}
const named = (name: string) => Object.assign(new Error(words), { name });

test("the log has the places of the program, and no line of a message", () => {
  for (const [name, error] of [
    ["Error", new Error(words)],
    ["TypeError", new TypeError(words)],
    ["Lost", new Lost({ message: words })],
    ["Mine", named("Mine")],
  ] as const) {
    const said = whyOf(Cause.die(error));
    assert.doesNotMatch(said, /Ann|live/, said);
    const [first, second] = said.split("\n");
    assert.equal(first, name);
    assert.match(second ?? "", /^ {4}at .*effect-why\.test\.ts:\d+:\d+\)?$/, said);
  }
});
test("what cannot be told from a message is left out", () => {
  // Node writes the stack when somebody first looks at it.
  const changed = (message: string) => {
    const error = new Error(words);
    assert.match(error.stack ?? "", /Ann/);
    return Object.assign(error, { message });
  };
  const made = Object.assign(new Error("no"), { stack: words });
  for (const error of [changed("I live"), changed("something else"), made])
    assert.equal(whyOf(Cause.die(error)), "Error");
  assert.equal(whyOf(Cause.die(named("Ann is here"))).split("\n")[0], "Error");
  assert.equal(whyOf(Cause.fail({ _tag: "Ann is here" })), "object");
  assert.equal(whyOf(Cause.fail(words)), "string");
  assert.match(
    whyOf(Cause.fail(new StorageUnavailable({ method: "GET", reason: "x" }))),
    /^StorageUnavailable/,
  );
  assert.equal(whyOf(Cause.interrupt()), "interrupted");
});
