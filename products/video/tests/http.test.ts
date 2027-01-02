/** What the server refuses, and the bytes it sends. */
import assert from "node:assert/strict";
import { test } from "vitest";
import { setup } from "./shared.ts";
import { bearer, origin, setup as ownServer } from "./support.ts";

test("malformed requests, other origins and input limits", async (t) => {
  const { app, key, sdk } = await setup(t);
  const post = (body: string, from = origin) =>
    app.request("/v1/videos", { method: "POST", headers: { ...bearer(key), origin: from }, body });
  for (const invalid of [
    "[",
    "null",
    "[]",
    '{"scenes":[]}',
    '{"video":1}',
    '{"unknown":true}',
    JSON.stringify({ scenes: [{ text: "Test", seconds: 1, background: "red,fade" }] }),
  ])
    assert.equal((await post(invalid)).status, 400, invalid);
  assert.equal((await post("x".repeat(65537))).status, 413);
  assert.equal((await post("{}", "https://example.org")).status, 403);
  assert.deepEqual(await sdk.list(), []);
  assert.deepEqual(await sdk.list("x".repeat(200)), []);
  await assert.rejects(sdk.list("x".repeat(201)), { status: 400 });
});

test("a browser writes only from the page itself, and only in an organization of its person", async (t) => {
  const { app, alice, bob, org, other } = await setup(t);
  const create = (headers: Record<string, string>) =>
    app.request("/api/videos", { method: "POST", headers, body: "{}" });
  assert.equal((await create({ origin })).status, 401);
  assert.equal((await create({ cookie: alice.cookie })).status, 403);
  assert.equal((await create({ cookie: alice.cookie, origin: "https://example.org" })).status, 403);
  assert.equal((await create({ cookie: bob.cookie, origin, "x-organization": other })).status, 403);
  assert.equal((await create({ cookie: bob.cookie, origin, "x-organization": org })).status, 200);
});

test("script-like text stays inert in a HyperFrames composition", async (t) => {
  const { app, alice, sdk } = await setup(t);
  const text = "</span><script>alert(1)</script>";
  const { id } = await sdk.create({
    scenes: [{ text, seconds: 3 }],
    overlays: [{ text: "Act I", start: 0, seconds: 2 }],
  });
  const preview = await app.request("/api/videos/" + id + "/preview", {
    headers: { cookie: alice.cookie },
  });
  const html = await preview.text();
  assert.ok(html.includes("&lt;script&gt;") && !html.includes("<script>alert"));
  assert.match(html, /data-track-index="1"/);
});

test("a player can ask for a part of a file", async (t) => {
  const bytes = Uint8Array.from({ length: 10 }, (_, i) => i);
  const { app, sdk, key } = await ownServer(t, { render: async () => bytes });
  const { id } = await sdk.create();
  await sdk.render(id, 1);
  const get = (range: string) =>
    app.request(`/v1/videos/${id}/exports/1`, { headers: { ...bearer(key), range } });
  for (const [range, content, expected] of [
    ["bytes=2-4", "bytes 2-4/10", [2, 3, 4]],
    ["bytes=8-", "bytes 8-9/10", [8, 9]],
    ["bytes=8-99", "bytes 8-9/10", [8, 9]],
    ["bytes=-3", "bytes 7-9/10", [7, 8, 9]],
    ["bytes=-99", "bytes 0-9/10", [...bytes]],
  ] as const) {
    const part = await get(range);
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), content);
    assert.equal(
      part.headers.get("content-length"),
      String(expected.length),
      "A browser shows the progress",
    );
    assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], expected);
  }
  assert.equal((await get("")).status, 200, "An empty one asks for no part");
  for (const range of ["bytes=10-", "bytes=4-2", "bytes=-0", "bytes=-", "lines=1-2"])
    assert.equal((await get(range)).status, 416, range);
});

test("a browser gets every module of Studio, without types and without packages it cannot load", async (t) => {
  const { app } = await setup(t);
  const page = "/static/studio/main.ts";
  const seen = new Set([page]);
  for (const path of seen) {
    const response = await app.request(path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type") ?? "", /javascript/);
    for (const [, name = ""] of (await response.text()).matchAll(/(?:from|import) "([^"]+)"/g)) {
      assert.match(
        name,
        /^\.\//,
        `${path} loads ${name}. Use \`import type\`, or ask the server in api.ts.`,
      );
      seen.add(new URL(name, origin + path).pathname);
    }
  }
  assert.ok(seen.size > 5);
  for (const name of ["none.ts", "..%2Fpanel.ts", "..%2F..%2Fsrc%2Fmain.ts", "Main.ts"])
    assert.equal((await app.request("/static/studio/" + name)).status, 404, name);
});

test("another spelling of a guarded address is never answered, for nobody and for an agent", async (t) => {
  const { app, key, sdk } = await setup(t);
  const { id } = await sdk.create({ title: "Private film" });
  const guarded = ["v1", "api"].flatMap((area) => [
    ...["videos", `videos/${id}`, `videos/${id}/open`, `videos/${id}/source`].map(
      (rest) => [area, rest] as const,
    ),
  ]);
  const spellings = guarded.flatMap(([area, rest]) => {
    const [first = ""] = area;
    const encoded = "%" + first.charCodeAt(0).toString(16) + area.slice(1);
    return [
      `/${area.toUpperCase()}/${rest}`,
      `/${area}//${rest}`,
      `//${area}/${rest}`,
      `/${encoded}/${rest}`,
    ];
  });
  for (const path of [...spellings, "/MCP", "/%6dcp", "//mcp", "/API/me", "/Studio", "/Connect"])
    for (const headers of [{}, bearer(key)]) {
      // Built by hand, because a path that starts with `//` would name another host.
      const response = await app.fetch(new Request(origin + path, { headers }));
      const text = await response.text();
      assert.ok([400, 401, 403, 404].includes(response.status), `${path} gave ${response.status}`);
      assert.doesNotMatch(text, /Private film/, path);
    }
});

test("the address of a page file cannot leave its folder", async (t) => {
  const { app } = await setup(t);
  for (const name of [
    "..%2Fstudio.html",
    "%2e%2e%2f%2e%2e%2fpackage.json",
    "studio/..%2Fpanel.ts",
    "studio%2Fmain.ts",
    "studio/%2e%2e%2f%2e%2e%2fsrc%2fsettings.ts",
    "..%5Cstudio.html",
  ])
    assert.equal((await app.fetch(new Request(`${origin}/static/${name}`))).status, 404, name);
});
