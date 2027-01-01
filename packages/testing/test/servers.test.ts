import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { test } from "node:test";
import { atEnd, FAULTS, freePort, listening, misbehaving, until } from "../src/index.ts";

test("what was opened last closes first, and one that fails does not keep the others open", async () => {
  for (const name of ["after", "onTestFinished"] as const) {
    const closed: string[] = [];
    const works: (() => unknown)[] = [];
    const add = (work: () => unknown) => works.push(work);
    const t = name === "after" ? { after: add } : { onTestFinished: add };
    atEnd(t, () => closed.push("database"));
    atEnd(t, () => Promise.reject(new Error("no")));
    atEnd(t, () => closed.push("server"));
    assert.equal(works.length, 1);
    await assert.rejects(async () => works[0]?.(), { message: "no" });
    assert.deepEqual(closed, ["server", "database"]);
    // The same object for the next test.
    atEnd(t, () => closed.push("later"));
    await works[1]?.();
    assert.deepEqual(closed, ["server", "database", "later"]);
  }
});

test("`until` gives what it found, and says what did not happen and why", async () => {
  let looked = 0;
  const found = await until(() => {
    looked += 1;
    if (looked < 3) throw new Error("not yet");
    return looked === 4 && "Saved";
  });
  assert.equal(found, "Saved");
  const refused = new Error("refused");
  await assert.rejects(
    until(() => Promise.reject(refused), { within: 30, what: "the page opens" }),
    { message: "It did not happen within 30 ms: the page opens", cause: refused },
  );
});

test("a handler has an address of its own, and nobody has it after the test", async () => {
  const works: (() => unknown)[] = [];
  const t = { after: (work: () => unknown) => works.push(work) };
  const origin = await listening(t, async (request) => {
    const headers = new Headers({ "x-was": `${request.method} ${new URL(request.url).pathname}` });
    headers.append("set-cookie", "a=1");
    headers.append("set-cookie", "b=2");
    return new Response(await request.text(), { status: 201, headers });
  });
  const answer = await fetch(`${origin}/notes?a=b`, { method: "POST", body: "text" });
  assert.deepEqual([answer.status, await answer.text()], [201, "text"]);
  assert.equal(answer.headers.get("x-was"), "POST /notes");
  assert.deepEqual(answer.headers.getSetCookie(), ["a=1", "b=2"]);
  for (const work of works) await work();
  await assert.rejects(fetch(origin));
});

test("a free port is free", async () => {
  const socket = connect(await freePort(), "127.0.0.1");
  const [error] = await once(socket, "error").catch((error: unknown) => [error]);
  assert.equal((error as NodeJS.ErrnoException).code, "ECONNREFUSED");
});

test("a service misbehaves in each way, and then it is well again", async (t) => {
  let sent = 0;
  const service = await misbehaving(t, () => {
    sent += 1;
    return Response.json({ id: 1 });
  });
  const ask = async () => {
    try {
      const answer = await fetch(`${service.origin}/send`, {
        ...{ method: "POST", body: "{}", signal: AbortSignal.timeout(300) },
      });
      const type = answer.headers.get("content-type");
      return [answer.status, type, await answer.text()].join(" ");
    } catch (error) {
      return (error as Error).name;
    }
  };
  const json = "application/json";
  const expected = new Map<unknown, string>([
    ["silent", "TimeoutError"],
    ["stuck", "TimeoutError"],
    ["cut", "TypeError"],
    ["half", "TypeError"],
    ["garbage", "TypeError"],
    ["page", "200 text/html <!doctype html><title>Sign in to the network</title>"],
    ["empty", "200  "],
  ]);
  for (const fault of FAULTS) {
    service.next(fault);
    const says = expected.get(fault) ?? `${fault} ${json} {"error":"made by a test"}`;
    assert.equal(await ask(), says, String(fault));
  }
  // It did its work where only the answer got lost, and nowhere else.
  assert.equal(sent, 2);
  assert.equal(await ask(), `200 ${json} {"id":1}`);
  service.always(503);
  assert.match(await ask(), /^503/);
  assert.match(await ask(), /^503/);
  service.always();
  assert.match(await ask(), /^200/);
  assert.deepEqual(new Set(service.asked), new Set(["POST /send"]));
  assert.equal(service.asked.length, FAULTS.length + 4);
});
