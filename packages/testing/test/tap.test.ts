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
