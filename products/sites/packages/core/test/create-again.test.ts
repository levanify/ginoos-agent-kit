import { expect, test, vi } from "vitest";
import { refuse } from "../src/errors.ts";
import { ann, bob, setup } from "./mcp-support.ts";

const input = { name: "Trip", change_id: "one" };
async function world() {
  const { connect, context, ports } = await setup();
  const agent = await connect(ann);
  const { sites } = context.services;
  const names = async () => (await sites.list(ann)).map(({ name }) => name);
  return { agent, connect, ports, sites, names };
}

test("the same call once more gives the site that it made, as it is now", async () => {
  const { agent, connect, names } = await world();
  const { data } = await agent.ok("create_site", input);
  const edit = { message: "two", changes: [{ path: "a.txt", content: "a" }] };
  await agent.ok("edit_files", { site: data.id, base_version: 1, ...edit });
  const again = await agent.ok("create_site", input);
  expect(again.data).toMatchObject({ id: data.id, draft_version: 2 });
  expect(await names()).toEqual(["Trip"]);
  // Another name, another key and another person each make a site of their own.
  await agent.ok("create_site", { ...input, name: "Other" });
  await agent.ok("create_site", { ...input, change_id: "two" });
  const { data: theirs } = await (await connect(bob)).ok("create_site", input);
  expect(theirs.id).not.toBe(data.id);
  expect((await names()).sort()).toEqual(["Other", "Trip", "Trip"]);
});

test("two at once make one site", async () => {
  const { agent, names } = await world();
  const both = await Promise.all([1, 2].map(() => agent.ok("create_site", input)));
  expect(both[0]?.data.id).toBe(both[1]?.data.id);
  expect(await names()).toEqual(["Trip"]);
});

test("what was left without files while the storage was away is finished by the same call", async () => {
  const { agent, ports, names, sites } = await world();
  const { put } = ports.blobs;
  ports.blobs.put = async () => {
    throw refuse("unavailable", "The storage for files does not answer or is too busy.");
  };
  const failed = await agent.call("create_site", input);
  expect(failed).toMatchObject({
    isError: true,
    text: expect.stringMatching(/^Error \(unavailable\)/),
  });
  expect(await names()).toEqual([]);
  ports.blobs.put = put;
  const { data } = await agent.ok("create_site", input);
  expect(data).toMatchObject({ draft_version: 1 });
  expect(await names()).toEqual(["Trip"]);
  expect(await sites.listTrash(ann)).toEqual([]);
});

test("a site whose first files were saved stays, although the answer of the database was lost", async () => {
  const { agent, ports, names } = await world();
  const { control } = ports;
  const { batch } = control;
  control.batch = async (statements) => {
    const results = await batch(statements);
    if (!statements.some((each) => each.sql.startsWith("INSERT INTO versions"))) return results;
    control.batch = batch;
    throw refuse("unavailable", "The database does not answer.");
  };
  expect(await agent.call("create_site", input)).toMatchObject({ isError: true });
  expect(await names()).toEqual(["Trip"]);
  expect((await agent.ok("create_site", input)).data).toMatchObject({ draft_version: 1 });
  expect(await names()).toEqual(["Trip"]);
});

test("a site that somebody moved to the trash does not come back by itself", async () => {
  const { agent, names, sites } = await world();
  const { data } = await agent.ok("create_site", input);
  await sites.trash(ann, data.id);
  expect(await agent.call("create_site", input)).toMatchObject({
    isError: true,
    text: expect.stringMatching(/^Error \(conflict\).*in the trash/),
  });
  expect(await names()).toEqual([]);
});

test("files that cannot be read or saved for a while are unavailable, and nothing is wrong with the call", async () => {
  const { agent, ports } = await world();
  const { data } = await agent.ok("create_site", { ...input, starter: "tracker" });
  const down = async () => {
    throw refuse("unavailable", "The storage for files does not answer or is too busy.");
  };
  vi.spyOn(ports.blobs, "get").mockImplementation(down);
  vi.spyOn(ports.blobs, "put").mockImplementation(down);
  const change = { path: "a.txt", content: "new" };
  for (const [tool, more] of [
    ["read_files", {}],
    ["load_preview", {}],
    ["edit_files", { base_version: 1, message: "two", changes: [change] }],
  ] as const)
    expect(await agent.call(tool, { site: data.id, ...more }), tool).toMatchObject({
      ...{ isError: true, text: expect.stringMatching(/^Error \(unavailable\)/) },
    });
});

test("a page in the preview hears that its data is unavailable while the database does not answer", async () => {
  const { agent, ports } = await world();
  const { data } = await agent.ok("create_site", { ...input, starter: "tracker" });
  ports.siteData = () => ({
    dialect: "sqlite",
    batch: async () => {
      throw refuse("unavailable", "The database does not answer.");
    },
  });
  const answer = await agent.ok("load_preview", { site: data.id, path: "/_sites/data/items" });
  expect(answer.data).toMatchObject({ status: 503, body: expect.stringContaining("unavailable") });
});
