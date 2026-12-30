/** What Agent Access hears about agents: everything that they did, once, and nothing that anybody wrote. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal } from "../src/engine.ts";
import { bearer, origin, setup, tone } from "./support.ts";

test("every way that a call can end is reported once, over MCP and HTTP", async (t) => {
  const { people, key, read, call, send, sdk, bob, org, share } = setup(t, {
    render: async () => {
      throw new Refusal(503, "render_failed", "No space left");
    },
  });
  const { id: video } = await sdk.create();
  await share(video, "viewer");
  const viewer = people.allow(bob.id, { organization: org });
  const edit = { revision: 1, title: "Secret" };
  const calls = [
    [key, "edit_video", { ...edit, revision: 7 }, "/edits", "refused"],
    [key, "edit_video", { revision: "Secret" }, "/edits", "refused"],
    [viewer, "edit_video", edit, "/edits", "denied"],
    [key, "render_video", { revision: 1 }, "/render", "failed"],
    [key, "edit_video", edit, "/edits", "ok"],
  ] as const;
  for (const [token, action, input, path, outcome] of calls) {
    const { length } = people.actions;
    const expected = {
      action,
      outcome,
      item: video,
      person: token === key ? people.actions[0]?.person : bob.id,
    };
    await call(token, action, { video, ...input });
    assert.partialDeepStrictEqual(people.actions.slice(length), [expected]);
    // The second edit is of an old revision, so only the others end in the same way.
    await send(
      token,
      "POST",
      `/videos/${video}${path}`,
      outcome === "ok" ? { ...input, revision: 2 } : input,
    );
    assert.partialDeepStrictEqual(people.actions.slice(length), [expected, expected]);
    assert.equal(people.actions.length, length + 2);
  }
  await send(read, "POST", `/videos/${video}/edits`, edit);
  assert.partialDeepStrictEqual(people.actions.at(-1), {
    action: "edit_video",
    outcome: "denied",
    item: video,
  });
});

test("a report has the ID of the project and the trace of Kit, and never what somebody wrote", async (t) => {
  const { app, people, key, org, alice, sdk } = setup(t);
  const { id } = await sdk.create({ title: "Secret plan" });
  await sdk.comment(id, 1, 0, "Secret note");
  await sdk.list("Secret");
  const trace = crypto.randomUUID();
  const ask = (path: string, given: string) =>
    app.request(path, { headers: { ...bearer(key), "x-kit-trace": given } });
  await ask("/v1/videos/" + id, trace);
  assert.deepEqual(
    people.actions.map(({ action, item, trace }) => [action, item, trace]),
    [
      ["create_video", id, null],
      ["comment_video", id, null],
      ["list_videos", undefined, null],
      ["read_video", id, trace],
    ],
  );
  for (const { person, organization, ms } of people.actions) {
    assert.deepEqual([person, organization], [alice.id, org]);
    assert.ok(ms !== undefined && ms >= 0);
  }
  await ask("/v1/videos/Secret", "Secret");
  assert.partialDeepStrictEqual(people.actions.at(-1), {
    action: "read_video",
    outcome: "refused",
    trace: null,
  });
  assert.doesNotMatch(JSON.stringify(people.actions), /Secret/);
});

test("files that an agent sends and takes are reported, and what a person does is not", async (t) => {
  const { app, alice, people, key, sdk, send } = setup(t, { render: async () => Uint8Array.of(1) });
  const { id } = await sdk.create();
  await sdk.render(id, 1);
  const { length } = people.actions;
  const { id: sound } = await sdk.upload(id, "cue.wav", "audio/wav", tone(1));
  await sdk.source(id);
  await sdk.download(id, 1);
  await send(key, "GET", `/videos/${id}/files/${sound}.wav`);
  await send(key, "GET", `/videos/${id}/files/none.wav`);
  await assert.rejects(sdk.download(id, 9));
  assert.deepEqual(
    people.actions.slice(length).map(({ action, outcome, item }) => [action, outcome, item]),
    [
      ["upload_media", "ok", id],
      ["download_source", "ok", id],
      ["download_video", "ok", id],
      ["download_media", "ok", id],
      ["download_media", "refused", id],
      ["download_video", "refused", id],
    ],
  );
  const reported = people.actions.length;
  const headers = { cookie: alice.cookie, origin };
  assert.equal((await app.request("/api/videos", { headers })).status, 200);
  assert.equal((await app.request("/api/videos", { method: "POST", headers, body: "{}" })).status, 200);
  assert.equal(people.actions.length, reported);
});
