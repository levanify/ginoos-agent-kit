/**
 * This product with the real Agent Access and Agent Kit, as agents use it: `pnpm test:kit`. Needs agent-kit and
 * agent-access-sdk next to this folder, both installed. Not a part of `check`.
 */
import assert from "node:assert/strict";
import { layerFrom } from "@agent-access/client/effect";
import { panel } from "../../../pilot/editor.ts";
import { withSuite } from "../../../pilot/suite.mjs";
import { openProduct } from "../scripts/open.ts";
import { product } from "../src/product.ts";

const through = (tool) => `${product.handle}_${tool}`;

await withSuite(19870, async (suite) => {
  const { add, connect, actions, world, products, owner, bob, org } = suite;
  await add(product.handle, async ({ origin, people }) => {
    const { handle, close } = await openProduct(origin, layerFrom(people));
    return { app: { fetch: handle }, stop: close };
  });
  const writer = await connect(["*"]);
  const reader = await connect(["*"], ["read"]);
  const colleague = await connect(["*"], ["read", "write"], bob);
  const read = through("read_note");
  const data = async (name, args) => {
    const answer = await writer.raw(through(name), args);
    assert.ok(!answer.isError, JSON.stringify(answer.content));
    return answer.structuredContent;
  };

  const { tools } = await writer.client.listTools();
  const ours = tools.filter(({ name }) => name.startsWith(through("")));
  console.log(`Kit offers ${ours.map(({ name }) => name).join(", ")}`);
  const hidden = ours.filter(({ _meta }) => _meta?.ui?.visibility?.includes("model") === false);
  assert.deepEqual(
    hidden.map(({ name }) => name),
    [through("view_note")],
  );
  assert.ok(!(await reader.tools()).includes(through("edit_note")));

  const home = await writer.call("kit_home");
  const start = home.start.find(({ open }) => open.tool === through("create_note"));
  assert.equal(start.title, "New note");
  const { id: note } = await data("create_note", { title: "Plan", body: "One", changeId: "one" });
  assert.equal(
    (await data("create_note", { title: "Plan", body: "One", changeId: "one" })).id,
    note,
  );
  const { items } = await writer.call("kit_home", { query: "plan" });
  assert.deepEqual(
    items.map(({ id, open }) => [id, open]),
    [[note, { tool: read, arguments: { note } }]],
  );

  await data("edit_note", { note, revision: 1, body: "Two" });
  const old = await writer.raw(through("edit_note"), { note, revision: 1, body: "Three" });
  assert.deepEqual([old.isError, old._meta.kit], [true, { refused: "request" }]);
  assert.ok((await colleague.raw(read, { note })).isError, "It is not shared with Bob");
  console.log("Home view, repeats, conflicts and people who may not see it: passed");

  await panel(writer.client, read, { note }, async (frame) => {
    await frame.getByLabel("Add to it").fill("Three");
    await frame.getByRole("button", { name: "Add" }).click();
    await frame.getByText("Two Three").waitFor();
  });
  assert.equal((await data("read_note", { note })).body, "Two\nThree");
  await panel(reader.client, read, { note }, async (frame) => {
    await frame.getByText("Two Three").waitFor();
    assert.equal(await frame.getByLabel("Add to it").count(), 0);
  });
  console.log("The panel in a browser, through Kit: passed");

  const { reference } = await writer.call("kit_reference", { tool: read, locator: { note } });
  assert.ok(!(await reader.raw("kit_resolve", { reference })).isError);
  assert.ok((await colleague.raw("kit_resolve", { reference })).isError);
  console.log("A link that other products can hold, and that gives no access: passed");

  // The owner signs in on the page and shares it. From then on Bob's agent sees it.
  const { origin } = products[product.handle];
  const cookies = (answer) =>
    answer.headers
      .getSetCookie()
      .map((each) => each.split(";")[0])
      .join("; ");
  // The suite listens only to what Kit needs, so the exchange of the code for a session goes in directly.
  const network = globalThis.fetch;
  globalThis.fetch = (input, init) =>
    String(input).endsWith("/oauth2/token")
      ? world.fetch("/oauth2/token", init)
      : network(input, init);
  const to = (answer) => new URL(answer.headers.get("location") ?? "", origin);
  const asked = await fetch(`${origin}/access/signin`, { redirect: "manual" });
  const allowed = to(await owner.send(to(asked).pathname + to(asked).search));
  const back = await fetch(allowed, { redirect: "manual", headers: { cookie: cookies(asked) } });
  const headers = { cookie: cookies(back), origin, "content-type": "application/json" };
  const { name } = await (await fetch(`${origin}/api/me`, { headers })).json();
  const sharing = `${origin}/api/${org}/notes/${note}/sharing`;
  const [found] = await (await fetch(`${sharing}?search=Bob`, { headers })).json();
  const body = JSON.stringify({ principal: found.principal, role: "viewer" });
  assert.equal((await fetch(sharing, { method: "POST", headers, body })).status, 200);
  assert.ok(!(await colleague.raw(read, { note })).isError);
  assert.ok((await colleague.raw(through("add_to_note"), { note, text: "No" })).isError);
  console.log(`${name} signed in and shared it with ${found.name}: passed`);

  const done = await actions();
  const about = done
    .filter((one) => one.item === note)
    .map(({ action, outcome }) => `${action} ${outcome}`);
  const times = (call) => about.filter((one) => one === call).length;
  // Kit and the product both report each call, and Agent Access shows it once.
  for (const call of ["edit_note ok", "edit_note refused", "add_to_note ok"])
    assert.equal(times(call), 1, call);
  assert.doesNotMatch(JSON.stringify(done), /Plan|Three/);
  console.log(`Agent Access shows: ${about.join(", ")}`);

  await world.permit(products[product.handle], `organization:${org}`, []);
  assert.ok(
    !(await writer.tools()).some((name) => name.startsWith(through(""))),
    "The permit ended",
  );
});
console.log(`${product.title} works in Agent Kit`);
