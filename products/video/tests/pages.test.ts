/** What a browser loads and what only people may do, address by address. */
import assert from "node:assert/strict";
import { must } from "@agent-kit/testing";
import { strFromU8, unzipSync } from "fflate";
import { test } from "vitest";
import { z } from "zod";
import manifest from "../package.json" with { type: "json" };
import { bearer, blackThenWhite, has, origin, sameFile, setup, tone } from "./support.ts";

test("the health check and the API description name the version of the package", async (t) => {
  const { app } = await setup(t);
  assert.deepEqual(await (await app.request("/healthz")).json(), {
    ok: true,
    version: manifest.version,
  });
  const { info } = await (await app.request("/v1/openapi.json")).json();
  assert.equal(info.version, manifest.version);
});

test("Studio opens for somebody who is signed in, and sends others to sign in", async (t) => {
  const { app, alice } = await setup(t);
  const start = await app.request("/");
  assert.deepEqual([start.status, start.headers.get("location")], [302, "/studio"]);

  for (const path of ["/studio", "/connect"]) {
    const { status, headers } = await app.request(path);
    assert.equal(status, 303, path);
    assert.match(headers.get("location") ?? "", /sign/, path);
  }
  const page = await app.request("/studio", { headers: { cookie: alice.cookie } });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.match(page.headers.get("cache-control") ?? "", /no-store/);
  const html = await page.text();

  const loaded = [...html.matchAll(/(?:src|href)="(\/static\/[^"]+)"/g)].map(
    ([, path = ""]) => path,
  );
  assert.ok(loaded.includes("/static/studio.css") && loaded.length > 2, String(loaded));
  for (const path of [...loaded, "/static/runtime.js", "/static/share-words.js"]) {
    const file = await app.request(path);
    assert.equal(file.status, 200, path);
    const type = path.endsWith(".css") ? "text/css" : "text/javascript";
    assert.equal(file.headers.get("content-type"), type, path);
    assert.ok((await file.text()).length > 200, path);
  }
  for (const name of ["none.js", "package.json", "..%2Fpackage.json", "studio.html"])
    assert.equal((await app.request("/static/" + name)).status, 404, name);
});

test("the page knows who is signed in and in which organizations", async (t) => {
  const { app, bob, org } = await setup(t);
  assert.equal((await app.request("/api/me")).status, 401);
  const me = await (await app.request("/api/me", { headers: { cookie: bob.cookie } })).json();
  has(me, {
    name: "Bob",
    organizations: [{ id: org, name: "Studio" }],
    mode: "access",
  });
});

test("only the owner sees who else can be let in and changes it, and no agent can", async (t) => {
  const { app, alice, bob, org, key, sdk, share } = await setup(t);
  const { id } = await sdk.create();
  const path = `/api/videos/${id}/sharing`;
  const sharing = z.object({
    roles: z.array(z.string()),
    shares: z.array(z.object({ role: z.string() })),
  });
  const look = async (cookie: string) => {
    const response = await app.request(path, { headers: { cookie } });
    return response.ok ? sharing.parse(await response.json()) : response.status;
  };
  assert.equal(await look(bob.cookie), 404);
  await share(id, "viewer");
  assert.deepEqual(await look(alice.cookie), {
    roles: ["viewer", "commenter", "editor"],
    shares: [{ role: "owner" }, { role: "viewer" }],
  });
  has(await look(bob.cookie), { roles: [] });
  assert.equal((await share(id, null, bob.cookie)).status, 403);

  const body = JSON.stringify({ principal: bob.in(org), role: "editor" });
  for (const address of [path, path.replace("/api", "/v1")]) {
    const headers = { ...bearer(key), origin, "content-type": "application/json" };
    const { status } = await app.request(address, { method: "POST", headers, body });
    assert.ok([401, 404].includes(status), `${address} answered an agent with ${status}`);
  }
  has((await sdk.open(id)).role, "owner");
  has(await look(alice.cookie), {
    shares: [{ role: "owner" }, { role: "viewer" }],
  });

  await share(id, null);
  assert.equal(await look(bob.cookie), 404);
  has(await look(alice.cookie), { shares: [{ role: "owner" }] });
});

test("the preview is the saved cut with its media, for those who may see it", async (t) => {
  const { app, alice, bob, sdk } = await setup(t);
  const { id } = await sdk.create();
  const { id: asset } = await sdk.upload(id, "a.wav", "audio/wav", tone(1));
  await sdk.edit(id, { revision: 1, title: "New", audio: [{ asset, start: 0.5, seconds: 1 }] });
  const preview = (cookie: string) =>
    app.request(`/api/videos/${id}/preview`, { headers: { cookie } });
  const html = await (await preview(alice.cookie)).text();
  assert.match(html, /Opening scene/);
  assert.match(html, new RegExp(`<audio [^>]*src="/api/videos/${id}/files/${asset}.wav"`));
  assert.match(html, /<script src="\/static\/runtime\.js"><\/script><\/head>/);
  assert.equal((await preview(bob.cookie)).status, 404);
});

for (const prefix of ["/v1", "/api"])
  test(`files go in and come out below ${prefix}, for those whose role allows it`, async (t) => {
    const film = blackThenWhite();
    const { app, alice, bob, org, people, sdk, share } = await setup(t, {
      render: async () => film,
    });
    const { id } = await sdk.create({ title: "Prepared", scenes: [{ text: "One", seconds: 3 }] });
    await sdk.render(id, 1);
    const sound = tone(1);
    const agents = new Map(
      [alice, bob].map(({ id }) => [id, people.allow(id, { organization: org })]),
    );
    const as = (person: typeof alice): Record<string, string> =>
      prefix === "/v1" ? bearer(must(agents.get(person.id))) : { cookie: person.cookie, origin };
    const ask = (person: typeof alice, path: string, body?: Uint8Array<ArrayBuffer>) =>
      app.request(`${prefix}/videos/${id}${path}`, {
        ...(body && { method: "POST", body }),
        headers: { ...as(person), "content-type": "audio/wav" },
      });

    const upload = "/media?name=cue.wav";
    const added = await (await ask(alice, upload, new Uint8Array(sound))).json();
    has(added, {
      name: "cue.wav",
      type: "audio/wav",
      duration: 1,
      bytes: sound.length,
    });
    const again = async (key: string, name = "cue.wav") => {
      const path = `/media?name=${name}&operationKey=${key}`;
      const answer = await ask(alice, path, new Uint8Array(sound));
      return answer.ok ? (await answer.json()).id : answer.status;
    };
    const kept = await again("one");
    assert.equal(await again("one"), kept, "Sent again after a lost answer");
    assert.notEqual(await again("two"), kept);
    assert.equal(await again("one", "other.wav"), 400, "The key of another file");
    assert.equal(await again("x".repeat(129)), 400);
    assert.equal((await sdk.media(id)).length, 3);
    const file = `/files/${added.id}.wav`;
    const bytes = async (path: string) => Buffer.from(await (await ask(alice, path)).arrayBuffer());
    sameFile(await bytes(file), sound);
    sameFile(await bytes("/exports/1"), film);
    const project = unzipSync(await bytes("/source"));
    has(JSON.parse(strFromU8(project["timeline.json"] ?? new Uint8Array())), {
      ...{ id, title: "Prepared", scenes: [{ text: "One", seconds: 3 }] },
    });
    assert.match(await (await ask(alice, "/files/shape.js")).text(), /import /);

    const reads = [file, "/exports/1", "/source", "/files/shape.js"];
    for (const path of reads) assert.equal((await ask(bob, path)).status, 404, path);
    assert.equal((await ask(bob, upload, new Uint8Array(sound))).status, 404);
    await share(id, "commenter");
    for (const path of reads) assert.equal((await ask(bob, path)).status, 200, path);
    assert.equal((await ask(bob, upload, new Uint8Array(sound))).status, 403);
    assert.equal((await sdk.media(id)).length, 3);
    await share(id, "editor");
    assert.equal((await ask(bob, upload, new Uint8Array(sound))).status, 200);

    const other = await sdk.create();
    const elsewhere = `${prefix}/videos/${other.id}${file}`;
    assert.equal(
      (await app.request(elsewhere, { headers: as(alice) })).status,
      404,
      "Media of another project",
    );
  });
