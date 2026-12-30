import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { monitor } from "../src/monitor.ts";

test("timeline reconciles late delivery and duplicates, isolates tenants and expires metadata", async () => {
  let clock = 1;
  const a = { read: randomUUID(), tables: randomUUID() },
    b = { read: randomUUID(), tables: randomUUID() };
  const timeline = monitor(":memory:", { a, b }, () => clock);
  const trace = randomUUID();
  const attempt = {
    organization: "a",
    trace,
    event: "tool",
    tool: "edit_base",
    product: "tables",
    outcome: "unconfirmed",
  } as const;
  const committed = {
    organization: "a",
    trace,
    product: "tables",
    id: randomUUID(),
    revision: 2,
    via: "agent",
    at: new Date().toISOString(),
  };
  const send = (key: string, body?: object) =>
    timeline.handle(
      new Request(
        "https://example.com/_kit/" + (body ? "outcomes" : "timeline"),
        {
          method: body ? "POST" : "GET",
          headers: { authorization: "Bearer " + key },
          body: body ? JSON.stringify(body) : undefined,
        },
      ),
    );
  const view = async (key: string) => (await send(key)).json();
  try {
    timeline.log(attempt);
    timeline.log({ ...attempt, trace: randomUUID(), outcome: "ok" });
    assert.equal((await view(a.read)).pending.length, 1);
    assert.equal((await send(a.tables)).status, 403);
    assert.equal((await send(a.read, committed)).status, 403);
    assert.equal((await send(b.tables, committed)).status, 403);
    assert.equal(
      (await send(a.tables, { ...committed, contents: "private" })).status,
      400,
    );
    for (let i = 0; i < 2; i++)
      assert.equal((await send(a.tables, committed)).status, 204);
    assert.equal((await view(a.read)).pending.length, 0);
    assert.equal((await view(a.read)).events.length, 3);
    assert.equal((await view(b.read)).events.length, 0);
    clock += 31 * 86400000;
    timeline.prune();
    assert.equal((await view(a.read)).events.length, 0);
  } finally {
    timeline.close();
  }
});
