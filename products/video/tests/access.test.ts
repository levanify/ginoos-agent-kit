/** Who gets in, and what they may do there. tests/actions.test.ts tries each action as each role. */
import assert from "node:assert/strict";
import { readPeople } from "@agent-access/client";
import { atEnd, must } from "@agent-kit/testing";
import { test } from "vitest";
import { z } from "zod";
import { createVideo } from "../src/server.ts";
import { bearer, database, options, origin, setup } from "./support.ts";

test("owner login and agent authorization use separate credentials", async (t) => {
  const owner = "example-owner-key-for-tests";
  const people = readPeople({ OWNER_KEY: owner }, options);
  const { app, close } = await createVideo({ origin, people, database: await database(t) });
  atEnd(t, close);
  const login = await app.request(origin + "/access/signin", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ key: owner, return: "/" }),
  });
  const cookie = must(login.headers.get("set-cookie")?.split(";")[0], "a session cookie");
  const root = await app.request("/connect", { headers: { cookie } });
  assert.match(must(root.headers.get("cache-control")), /no-store/);
  const { address, key } = z
    .object({ address: z.string(), key: z.string() })
    .parse(await root.json());
  assert.equal(address, origin + "/mcp");
  assert.notEqual(key, owner);
  for (const auth of [new Headers({ cookie }), new Headers(bearer(owner)), new Headers()]) {
    const response = await app.request("/v1/videos", { headers: auth });
    assert.equal(response.status, 401);
    assert.match(must(response.headers.get("www-authenticate")), /Bearer/);
  }
  assert.equal((await app.request("/v1/videos", { headers: bearer(key) })).status, 200);
});

test("read scopes, organization and person boundaries, revocation", async (t) => {
  const { app, people, org, other, alice, bob, sdk, key, read, client } = await setup(t, {
    render: async () => Uint8Array.of(1),
  });
  const video = await sdk.create();
  await sdk.render(video.id, video.revision);
  assert.deepEqual(await client(read).read(video.id), video);
  assert.equal((await sdk.open(video.id)).role, "owner");
  assert.equal((await client(read).open(video.id)).role, "viewer");
  assert.equal((await client(read).status(video.id)).studio, origin + "/studio#" + video.id);
  await assert.rejects(client(read).create(), { status: 403 });
  await assert.rejects(client(read).upload(video.id, "a.wav", "audio/wav", Uint8Array.of(1)), {
    status: 403,
  });
  for (const token of [
    people.allow(bob.id, { organization: org }),
    people.allow(alice.id, { organization: other }),
  ]) {
    const stranger = client(token);
    assert.deepEqual(await stranger.list(), []);
    await assert.rejects(stranger.read(video.id), { status: 404 });
    await assert.rejects(stranger.download(video.id, 1), { status: 404 });
    await assert.rejects(stranger.source(video.id), { status: 404 });
    await assert.rejects(stranger.upload(video.id, "a.wav", "audio/wav", Uint8Array.of(1)), {
      status: 404,
    });
    await assert.rejects(stranger.render(video.id, 1), { status: 404 });
  }
  people.disallow(key);
  await assert.rejects(sdk.read(video.id), { status: 401 });
  assert.equal((await app.request("/mcp", { method: "POST", headers: bearer(key) })).status, 401);
});

test("human grants project roles, another agent comments, edits and loses access on revocation", async (t) => {
  const { bob, people, org, sdk, client, share } = await setup(t);
  const { id } = await sdk.create({
    title: "Documentary",
    scenes: [{ text: "Opening", seconds: 4 }],
  });
  const codex = client(people.allow(bob.id, { organization: org, name: "Codex" }));
  const split = { op: "split", index: 0, at: 1 } as const;

  assert.equal((await share(id, "viewer")).status, 200);
  assert.deepEqual(
    (await codex.list()).map((project) => project.id),
    [id],
  );
  await assert.rejects(codex.comment(id, 1, 1, "Review"), { status: 403 });
  assert.equal((await share(id, "commenter")).status, 200);
  await codex.comment(id, 1, 1, "Split here");
  await assert.rejects(codex.cut(id, 1, [split]), { status: 403 });

  assert.equal(
    (await share(id, "editor", bob.cookie)).status,
    403,
    "Only the owner decides who gets in",
  );
  assert.equal((await share(id, "owner")).status, 400, "Nobody gives away a project");
  assert.equal((await share(id, "editor")).status, 200);
  await assert.rejects(codex.cut(id, 1, [split, { op: "remove", index: 9 }]), { status: 400 });
  assert.equal((await sdk.read(id)).revision, 1, "One wrong operation undoes the others");
  await codex.cut(id, 1, [split]);
  assert.deepEqual(
    (await sdk.read(id)).scenes.map((s) => s.seconds),
    [1, 3],
  );
  await assert.rejects(sdk.edit(id, { revision: 1, title: "Stale" }), { status: 409 });
  assert.equal((await sdk.history(id))[0]?.author, "Bob via Codex");
  assert.equal((await sdk.comments(id))[0]?.body, "Split here");
  const restored = await sdk.restore(id, 2, 1);
  assert.equal(restored.revision, 3);
  assert.equal(restored.scenes.length, 1);

  assert.equal((await share(id, null)).status, 200);
  await assert.rejects(codex.read(id), { status: 404 });
  await assert.rejects(codex.history(id), { status: 404 });
  await assert.rejects(codex.source(id), { status: 404 });
  assert.deepEqual(await codex.list(), []);
});

test("a film from before somebody joined an organization stays theirs, and only theirs", async (t) => {
  const { app, people, org, alice, client } = await setup(t);
  const cara = people.person("Cara");
  const browse = async (cookie: string, path: string, body?: object) => {
    const init = body && { method: "POST", body: JSON.stringify(body) };
    return app.request("/api/videos" + path, { ...init, headers: { cookie, origin } });
  };
  const titles = async (cookie: string) =>
    (await (await browse(cookie, "")).json()).videos.map(({ title }: { title: string }) => title);
  const { id } = await (await browse(cara.cookie, "", { title: "Before" })).json();
  people.join(cara.id, org);
  await browse(cara.cookie, "", { title: "After" });

  assert.deepEqual(await titles(cara.cookie), ["After", "Before"]);
  for (const path of ["", "/open", "/preview", "/history"])
    assert.equal((await browse(cara.cookie, `/${id}${path}`)).status, 200, path);
  assert.equal(
    (await browse(cara.cookie, `/${id}/edits`, { revision: 1, title: "Mine" })).status,
    200,
  );

  assert.deepEqual(await titles(alice.cookie), []);
  assert.equal((await browse(alice.cookie, "/" + id)).status, 404);
  const [inStudio, alone] = [org, null].map((organization) =>
    client(people.allow(cara.id, { organization })),
  );
  assert.ok(inStudio && alone);
  const seen = (await inStudio.list()).map(({ title }) => title);
  assert.deepEqual(seen, ["After"], "An agent for the organization sees nothing personal");
  await assert.rejects(inStudio.read(id), { status: 404 });
  assert.equal((await alone.read(id)).title, "Mine");
});
