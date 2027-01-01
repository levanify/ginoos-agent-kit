/** Answers of a real service in a file: without keys, and only what a test that passed has seen. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { pathToFileURL } from "node:url";
import { listening, recorded } from "../src/index.ts";

const key = "key-of-the-real-account-4711";
const passed = Buffer.from(`me:${key}`).toString("base64");

/** A service with two pages that gives keys back in many ways, and a file for its answers. */
async function service(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "recorded-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const asked: string[] = [];
  const of = await listening(t, async (request) => {
    const url = new URL(request.url);
    asked.push(url.pathname + url.search);
    if (url.pathname === "/shape") return Response.json({ note: "ghp_0123456789abcdefghij0123" });
    if (url.pathname === "/field") return Response.json({ [key]: 1 });
    if (url.pathname === "/image") return new Response(new Uint8Array([255, 0, 1]));
    if (url.searchParams.has("page_token"))
      return Response.json({ items: [2], body: await request.text() });
    return Response.json(
      {
        ...{ items: [1], access_token: "another-one-5522", clientSecret: "and-one-more-6633" },
        ...{ sentTo: request.url, heard: request.headers.get("authorization"), twice: key },
        next: `${url.origin}/items?page_token=second`,
        text: `signed https://files.example/a?signature=abcdef123&size=2`,
      },
      { headers: { "x-account": "somebody", "retry-after": "3", "set-cookie": "sid=12345678" } },
    );
  });
  const file = pathToFileURL(join(folder, "deep", "answers.json"));
  const text = () => readFileSync(file, "utf8");
  return { of, file, asked, text };
}
/** The code of a product: all items, from page to page. */
async function items(origin: string, secret: string) {
  const headers = { authorization: `Basic ${Buffer.from(`me:${secret}`).toString("base64")}` };
  const first = await fetch(`${origin}/items?api_key=${secret}`, { headers });
  const one = (await first.json()) as { items: number[]; next: string };
  const second = await fetch(one.next, { method: "POST", headers, body: `{"from":"${one.next}"}` });
  const two = (await second.json()) as { items: number[] };
  await fetch(`${origin}/field`);
  return { all: [...one.items, ...two.items], wait: first.headers.get("retry-after") };
}
const recording = (t: TestContext) => {
  process.env.TEST_RECORD = "1";
  const stop = () => {
    delete process.env.TEST_RECORD;
  };
  t.after(stop);
  return stop;
};

test("what was recorded is answered again without the service, and has no key", async (t) => {
  const { of, file, asked, text } = await service(t);
  const all = { all: [1, 2], wait: "3" };
  const stop = recording(t);
  const work = (secret: string) => async (origin: string) => {
    assert.deepEqual(await items(origin, secret), all);
  };
  await recorded(t, { of, file, secrets: [key] }, work(key));
  stop();
  assert.equal(asked.length, 3);
  const secrets = [key, passed, "another-one-5522", "and-one-more-6633", "abcdef123", "12345678"];
  for (const secret of [...secrets, "somebody"]) assert(!text().includes(secret), secret);
  assert.match(text(), /page_token=second/);
  assert.match(text(), /size=2/);

  await recorded(t, { of, file, secrets: [undefined] }, work("a-pretend-key"));
  assert.equal(asked.length, 3);
});

test("a missing recording fails, also if the code hides it, and so does one that nobody needs", async (t) => {
  const { of, file } = await service(t);
  const all = { of, file, secrets: [key] };
  const ask = (path: string, body?: string) => (origin: string) =>
    fetch(origin + path, body === undefined ? {} : { method: "POST", body });
  await assert.rejects(recorded(t, all, ask("/image")), { message: /^There is no recording at / });
  const stop = recording(t);
  await recorded(t, all, async (origin) => {
    await ask("/image")(origin);
    await ask("/items?page_token=1", "one")(origin);
  });
  stop();
  await assert.rejects(recorded(t, all, ask("/other")), {
    message: /has no answer to GET \/other\./,
  });
  await assert.rejects(recorded(t, all, ask("/items?page_token=1", "two")), {
    message: /has no answer to POST \/items\?page_token=1, with another body\./,
  });
  await assert.rejects(recorded(t, all, ask("/image")), {
    message: /Nobody asks for POST \/items\?page_token=1 /,
  });
  const twice = async (origin: string) => {
    for (const _ of [1, 2]) await ask("/image")(origin);
  };
  await assert.rejects(recorded(t, all, twice), { message: /has no answer to GET \/image\./ });
});

test("nothing is saved when the test fails, or when something could be a key", async (t) => {
  const { of, file, text } = await service(t);
  const all = { of, file, secrets: [key] };
  recording(t);
  const wrong = new Error("not as expected");
  await assert.rejects(
    recorded(t, all, async (origin) => {
      await fetch(`${origin}/image`);
      throw wrong;
    }),
    wrong,
  );
  const see = (path: string) => (origin: string) => fetch(origin + path);
  await assert.rejects(recorded(t, all, see("/shape")), { message: /looks like a key/ });
  await assert.rejects(recorded(t, { ...all, secrets: [undefined] }, see("/image")), {
    message: /set every key that `secrets` names/,
  });
  await assert.rejects(recorded(t, { ...all, secrets: ["abc"] }, see("/image")), {
    message: /A key of 3 characters/,
  });
  assert.throws(text);
});
