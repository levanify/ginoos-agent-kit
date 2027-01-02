import { expect, test } from "vitest";
import { sql } from "../src/db/sql.ts";
import { isSiteError } from "../src/errors.ts";
import { all, migrate, type Services } from "./promises.ts";
import { ann, bob, eve, manifest, member, setup } from "./sites-support.ts";
import { type TestPorts, testPorts } from "./support.ts";

const HOST = "cdn.example.com";
/** What an owner can change, with a site that has two versions, one secret, and a host to approve. */
const changes = {
  "save a version": ({ sites }, id) =>
    sites.commit(bob, id, {
      ...{ baseVersion: 2, message: "third" },
      changes: [{ path: "index.html", content: "<h1>Three</h1>" }],
    }),
  publish: ({ sites }, id) => sites.publish(bob, id, 2),
  "approve a publication": async ({ sites }, id) => {
    const { url } = await sites.get(ann, id);
    return sites.approvePublication(bob, id, 2, null, url);
  },
  rename: ({ sites }, id) => sites.rename(bob, id, { name: "Other" }),
  "change the address": ({ sites }, id) => sites.rename(bob, id, { slug: "elsewhere" }),
  trash: ({ sites }, id) => sites.trash(bob, id),
  share: ({ sites }, id) => sites.share(bob, id, { principal: member(eve), role: "viewer" }),
  unshare: ({ sites }, id) => sites.unshare(bob, id, member(eve)),
  "approve a host": ({ sites }, id) => sites.setHostApproval(bob, id, HOST, true),
  "enter a secret": ({ sources }, id) =>
    sources.setSecret(bob, id, { name: "OTHER_KEY", host: HOST, value: "12345678" }),
  "delete a secret": ({ sources }, id) => sources.deleteSecret(bob, id, "API_KEY"),
} satisfies Record<string, (services: Services, id: string) => Promise<unknown>>;

async function world(given?: TestPorts) {
  const { context, ports, sites, newSite } = await setup(given);
  const { id } = await newSite();
  await sites.commit(ann, id, {
    ...{ baseVersion: 1, message: "second" },
    changes: [{ path: "site.json", content: manifest({ hosts: [HOST] }) }],
  });
  for (const user of [bob, eve])
    await sites.share(ann, id, { principal: member(user), role: "owner" });
  const secret = { name: "API_KEY", host: HOST, value: "12345678" };
  await context.services.sources.setSecret(ann, id, secret);
  const rows = async () => {
    const { control } = ports;
    return {
      sites: await all(control, sql`SELECT * FROM sites`),
      versions: await all(control, sql`SELECT number, message FROM versions ORDER BY number`),
      shares: await all(control, sql`SELECT * FROM shares ORDER BY principal`),
      hosts: await all(control, sql`SELECT * FROM approved_hosts`),
      secrets: await all(control, sql`SELECT * FROM secrets ORDER BY name`),
      reviews: await all(control, sql`SELECT * FROM publish_reviews`),
      activity: await all(control, sql`SELECT * FROM activity ORDER BY id`),
    };
  };
  return { ports, id, rows, services: context.services };
}

test.each(Object.entries(changes))(
  "to %s, somebody has to be allowed to until it is saved",
  async (name, change) => {
    let refused = 0;
    // At every step of the change, until it is done.
    for (let at = 0; ; at++) {
      const { ports, id, rows, services } = await world();
      const { control } = ports;
      const { batch } = control;
      let step = 0;
      let before: Awaited<ReturnType<typeof rows>> | undefined;
      control.batch = async (statements) => {
        if (step++ === at) {
          control.batch = batch;
          await services.sites.unshare(ann, id, member(bob));
          before = await rows();
        }
        return batch(statements);
      };
      const answer = await change(services, id).then(
        () => "done",
        (error: unknown) => (isSiteError(error) ? error.code : String(error)),
      );
      control.batch = batch;
      if (!before) break;
      expect(await rows(), `${name}, before step ${at}`).toEqual(before);
      // What is read after the change can be refused too.
      if (answer !== "done") expect(answer, `${name}, before step ${at}`).toBe("not_found");
      if (answer === "not_found") refused++;
    }
    expect(refused).toBeGreaterThan(1);
  },
);

test("somebody who is made an editor while they move a site to the trash does not do it", async () => {
  const { ports, id, services } = await world();
  const { control } = ports;
  const { batch } = control;
  control.batch = async (statements) => {
    if (statements.some((each) => each.sql.startsWith("UPDATE sites SET trashed_at"))) {
      control.batch = batch;
      await services.sites.share(ann, id, { principal: member(bob), role: "editor" });
    }
    return batch(statements);
  };
  await expect(services.sites.trash(bob, id)).rejects.toMatchObject({ code: "not_found" });
  expect((await services.sites.get(bob, id)).role).toBe("editor");
});

test("somebody who may no longer edit a site does not have its source fetched", async () => {
  const { ports, id, services } = await world();
  const sources = { weather: { url: "https://api.example.com/", into: "weather" } };
  const content = manifest({ collections: { weather: {} }, sources });
  const changes = [{ path: "site.json", content }];
  await services.sites.commit(ann, id, { baseVersion: 2, message: "third", changes });
  let asked = 0;
  ports.outbound = async () => {
    asked++;
    return Response.json({});
  };
  const { control } = ports;
  const { batch } = control;
  control.batch = async (statements) => {
    if (statements.some((each) => each.sql.startsWith("UPDATE sources SET lease"))) {
      control.batch = batch;
      await services.sites.unshare(ann, id, member(bob));
    }
    return batch(statements);
  };
  await expect(services.sources.refresh(bob, id, "weather")).rejects.toMatchObject({
    code: "not_found",
  });
  expect(asked).toBe(0);
  expect(await services.sources.refresh(ann, id, "weather")).toMatchObject({ state: "ok" });
  expect(asked).toBe(1);
});

test("to write data, somebody has to be a member until it is stored, however many groups they are in", async () => {
  // One database for everything, as on Node.
  const given = await testPorts();
  await migrate(given.control, "site_data");
  given.siteData = () => given.control;
  const { ports, id, services } = await world(given);
  const content = manifest({ collections: { items: {} } });
  await services.sites.commit(ann, id, {
    ...{ baseVersion: 2, message: "third" },
    changes: [{ path: "site.json", content }],
  });
  const groups = Array.from({ length: 200 }, (_, index) => `group:${index}` as const);
  const principals = [...groups, ...bob.identity.principals];
  const actor = { ...bob, identity: { ...bob.identity, principals } };
  const { manifest: live } = await services.sites.readVersion(await services.sites.get(ann, id));
  const write = (name: string) =>
    services.data.write({ siteId: id, manifest: live, actor, membership: "owner" }, [
      { op: "create", collection: "items", id: name, data: {} },
    ]);
  await expect(write("first")).resolves.toMatchObject([{ id: "first" }]);

  const { control } = ports;
  const { batch } = control;
  control.batch = async (statements) => {
    if (statements.some((each) => each.sql.startsWith("INSERT INTO documents"))) {
      control.batch = batch;
      await services.sites.unshare(ann, id, member(bob));
    }
    return batch(statements);
  };
  await expect(write("second")).rejects.toMatchObject({ code: "forbidden" });
  expect(await all(control, sql`SELECT id FROM documents`)).toEqual([{ id: "first" }]);
});
