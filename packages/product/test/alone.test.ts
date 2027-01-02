/** What a server on somebody's own computer does without any setting. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isOnThisComputer } from "../src/effect/index.ts";
import { secretIn } from "../src/effect/node.ts";

test("a secret is made once, with its folder, and only its owner can read it", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "alone-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = join(folder, "data", "owner-key");
  const secret = secretIn(file);
  assert.match(secret, /^[\w-]{43}$/);
  assert.equal(secretIn(file), secret);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(join(folder, "data")).mode & 0o777, 0o700);
  assert.notEqual(secretIn(join(folder, "data", "other")), secret);

  const mine = join(folder, "mine");
  writeFileSync(mine, "my own words\n");
  assert.equal(secretIn(mine), "my own words");
  assert.throws(() => secretIn(join(mine, "below-a-file")), /file already exists/);

  // The computer went off while it was written, or another server is writing it right now.
  const empty = join(folder, "empty");
  writeFileSync(empty, "\n");
  assert.throws(() => secretIn(empty), /empty is empty/);
});

test("only these names are this computer", () => {
  for (const host of ["127.0.0.1", "localhost", "::1", "[::1]"]) assert.ok(isOnThisComputer(host));
  for (const host of ["0.0.0.0", "::", "", "localhost.example.com", "192.168.1.4"])
    assert.ok(!isOnThisComputer(host), host);
});
