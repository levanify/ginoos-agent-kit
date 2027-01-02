import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { atEnd } from "../src/index.ts";
import { tapped } from "../src/tap.ts";

const url = process.env.TEST_DATABASE_URL;
const skip = !url && "it needs a real Postgres at TEST_DATABASE_URL";
const TIDIES = "DELETE FROM pg_description WHERE false";
const LOOKS = "SELECT 'work' AS looks";

test("what a server does once after its start is not what it always does", { skip }, async (t) => {
  const tap = await tapped(t, url ?? "");
  const client = new pg.Client({ connectionString: tap.url });
  await client.connect();
  // The line closes first, and the client hears of it.
  client.on("error", () => {});
  atEnd(t, () => client.end());

  await client.query("SELECT 'the start' AS has");
  const tidied = client.query("SELECT pg_sleep(0.3)").then(() => client.query(TIDIES));
  await tap.learnIdle(600);
  await tidied;
  assert(!tap.isIdle(TIDIES), "An action that sends the same is left out of the tests");

  const looking = setInterval(() => void client.query(LOOKS).catch(() => {}), 100);
  await tap.learnIdle(400);
  clearInterval(looking);
  assert(tap.isIdle(LOOKS));
});

test("what a server looks for by itself is no part of what an action does", { skip }, async (t) => {
  const tap = await tapped(t, url ?? "");
  const [own, other] = [tap.url, tap.url].map((connectionString) => {
    const client = new pg.Client({ connectionString });
    // The line closes first, and the client hears of it.
    client.on("error", () => {});
    atEnd(t, () => client.end());
    return client;
  });
  assert(own && other);
  await Promise.all([own.connect(), other.connect()]);
  /** As the jobs of `@miso-agent-stack/database` do: each time with another ID in the statement, and in a transaction. */
  const look = async () => {
    await own.query("BEGIN");
    await own.query(`SELECT '${crypto.randomUUID()}' AS looks`);
    await own.query("COMMIT");
  };
  const learning = tap.learnIdle(400);
  for (let at = 0; at < 8; at += 1) {
    await look();
    await new Promise((done) => setTimeout(done, 50));
  }
  await learning;
  const { statements } = await tap.watch(async () => {
    await look();
    for (const text of ["BEGIN", "SELECT 'an action' AS asks", "COMMIT"]) await other.query(text);
    await look();
  });
  assert.deepEqual(
    statements.map(({ text }) => text),
    ["BEGIN", "SELECT 'an action' AS asks", "COMMIT"],
  );
});
