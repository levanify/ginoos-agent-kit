/** Kanban, CRM and Harness: links between products, teams inside one, and an app that acts for people. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readPeople } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Effect, Exit, Scope } from "effect";
import { makeGateway } from "../products/harness/packages/harnesses/src/gateway.ts";
import { projectOf } from "../products/harness/packages/server/src/people.ts";
import { connectedProducts } from "../products/harness/packages/server/src/products.ts";
import { withSuite } from "./suite.mjs";

await withSuite(19870, async (suite) => {
  const { world, owner, bob, org, person, front, products, logs, settings } = suite;
  const { add, connect, actions, close } = suite;
  await add("kanban", async ({ origin, people }) => {
    const { application } = await import("../../agent-kanban-sdk/dist/http.js");
    const { Kanban } = await import("../../agent-kanban-sdk/dist/index.js");
    const board = await Kanban.open("memory:");
    return { app: application(board, people, origin), stop: () => board.close() };
  });
  await add("crm", async ({ origin, people }) => {
    const { application } = await import("../../agent-crm-sdk/dist/src/http.js");
    const { Database } = await import("../../agent-crm-sdk/dist/src/database.js");
    const db = await Database.open("memory:");
    return { app: application(db, origin, people), stop: () => db.close() };
  });

  // Harness has one connection to Kit for each person, and hands it to the agents that it runs.
  const harness = await world.project("Harness");
  const query = new URLSearchParams({
    ...{ project: harness.id, resource: front.resource, return: harness.origin },
  });
  await owner.post(`/agents/allow?${query}`, {
    ...{ do: "allow", organization: org, scope: ["read", "write"] },
    ...{ allProducts: "yes", product: Object.values(products).map(({ id }) => id) },
  });
  const people = readPeople(settings(harness), projectOf(harness.origin));
  const mine = await Effect.runPromise(
    Effect.provide(
      connectedProducts({ person, organization: org }, front.resource),
      layerFrom(people),
    ),
  );
  assert.deepEqual(
    mine.map(({ name }) => name),
    ["agent-kit"],
  );
  const scope = Scope.makeUnsafe();
  close.push(() => Effect.runPromise(Scope.close(scope, Exit.void)));
  const grant = await Effect.runPromise(
    Effect.flatMap(makeGateway(), (proxy) => proxy.grant({ type: "login" }, mine)).pipe(
      Scope.provide(scope),
    ),
  );
  const managed = new Client({ name: "harness", version: "1" });
  await managed.connect(new StreamableHTTPClientTransport(new URL(grant.mcpServers[0].url)));
  close.push(() => managed.close());
  const invoke = async (name, args) => {
    const result = await managed.callTool({ name, arguments: args });
    assert.ok(!result.isError, `${name} ${JSON.stringify(result.content).slice(0, 300)}`);
    return result.structuredContent;
  };

  const first = await connect(["*"]);
  const second = await connect(["*"], undefined, bob);
  const onlyBoard = await connect([products.kanban.id], ["read"], bob);
  const names = await first.tools();
  assert.ok(names.includes("crm_get") && names.includes("kanban_commit"));
  assert.ok(!names.some((name) => name.startsWith("crm_crm_")));
  assert.ok(!(await onlyBoard.tools()).includes("crm_get"));
  assert.deepEqual((await managed.listTools()).tools.map(({ name }) => name).sort(), names.sort());

  // A deal without a team is only for whoever made it and the admins.
  const data = { name: "Example" };
  const { value: company } = await invoke("crm_create_company", { key: "company", data });
  const input = {
    key: "deal",
    data: {
      ...{ name: "Confidential", companyId: company.id, pipeline: "Sales" },
      ...{ stage: "Discovery", team: [] },
    },
  };
  const { value: deal } = await invoke("crm_create_deal", input);
  assert.equal((await invoke("crm_create_deal", input)).value.id, deal.id);
  const link = await invoke("kit_reference", {
    tool: "crm_get",
    locator: { kind: "deals", id: deal.id },
  });
  assert.ok(link.reference.startsWith("kitref.v1."));

  // A task can point at it. Reading the task says nothing about the deal.
  const change = {
    ...{ project: "WORK", expectedRevision: 0, requestId: randomUUID() },
    edits: [
      { type: "createProject", name: "Work" },
      { type: "create", fields: { title: "Next steps", references: [link.reference] } },
    ],
  };
  const saved = await invoke("kanban_commit", change);
  assert.deepEqual(await invoke("kanban_commit", change), saved);
  const locator = { project: "WORK", task: "WORK-1" };
  const task = await onlyBoard.raw("kanban_task", locator);
  assert.deepEqual(task.structuredContent.task.references, [link.reference]);
  assert.ok(!JSON.stringify(task).includes(deal.name));
  const opened = await first.raw("kit_resolve", link);
  assert.equal(opened.structuredContent.value.name, deal.name);
  for (const other of [onlyBoard, second])
    assert.ok((await other.raw("kit_resolve", link)).isError);
  const toTask = await invoke("kit_reference", { tool: "kanban_task", locator });
  const same = await onlyBoard.raw("kit_resolve", toTask);
  assert.equal(same.structuredContent.task.title, "Next steps");

  const { resources } = await first.client.listResources();
  for (const handle of ["kanban", "crm"]) {
    const { uri } = resources.find((one) => one.uri.startsWith(`ui://kit/${handle}/`));
    const [page] = (await first.client.readResource({ uri })).contents;
    assert.match(page.text, /ui\/initialize/);
    assert.ok(page.text.includes(`content="${handle}_"`));
  }
  const did = await actions();
  const created = did.filter(
    ({ product, action }) => product === "crm" && action === "create_deal",
  );
  assert.equal(created.length, 2);
  assert.ok(created.every((one) => one.outcome === "ok" && one.person && one.connection));
  for (const kept of [did, logs]) {
    assert.doesNotMatch(JSON.stringify(kept), /Confidential|Next steps/);
    assert.ok(!JSON.stringify(kept).includes(link.reference));
  }
  console.log("Harness, two people, teams, replay, links between products and both panels passed.");
});
