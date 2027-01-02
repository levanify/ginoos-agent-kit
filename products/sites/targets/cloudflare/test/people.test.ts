import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { until } from "@miso-agent-stack/testing";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createTestHarness } from "wrangler";

const asked: string[] = [];
const identity = (id: string) => ({
  person: { id, name: id, email: `${id}@example.com`, confirmed: true },
  ...{ organizations: [], principals: [`person:${id}`], signedOutAt: null },
});
/** How many requests want to know it at the same time. */
const WANTED = new Map([
  ["ann", 3],
  ["bob", 2],
]);
const begun = async (person: string) =>
  Number(await (await server.fetch(`http://people/begun?person=${person}`)).text());
/** What it was told that agents did, also when it did not take it. */
const told: unknown[] = [];
/** An Agent Access that answers once all of them have begun. What agents did it takes only at the second try. */
const access = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  if (request.url === "/v1/record") {
    told.push(JSON.parse(body));
    response.statusCode = told.length === 1 ? 503 : 200;
    response.end("{}");
    return;
  }
  const { person } = JSON.parse(body) as { person: string };
  asked.push(person);
  await until(async () => (await begun(person)) === WANTED.get(person));
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(identity(person)));
});
let server: ReturnType<typeof createTestHarness>;

beforeAll(async () => {
  await new Promise<void>((resolve) => access.listen(0, "127.0.0.1", resolve));
  server = createTestHarness({
    workers: [
      {
        config: {
          name: "people",
          main: fileURLToPath(new URL("./people-worker.ts", import.meta.url)),
          compatibility_date: "2026-12-15",
          vars: {
            AGENT_ACCESS_URL: `http://127.0.0.1:${(access.address() as AddressInfo).port}`,
            AGENT_ACCESS_ID: "sites",
            AGENT_ACCESS_SECRET: "secret-for-this-test-only-0123456789",
          },
        },
      },
    ],
  });
  await server.listen();
}, 60_000);
afterAll(async () => {
  await server.close();
  access.close();
});

const ask = async (path: string, person: string) => {
  const response = await server.fetch(`http://people/${path}?person=${person}`);
  return response.ok && path === "who" ? response.json() : response.status;
};

test("requests that want the same answer at once share one question", async () => {
  const ann = identity("ann");
  expect(await Promise.all(["ann", "ann", "ann"].map((id) => ask("who", id)))).toEqual([
    ...[ann, ann, ann],
  ]);
  expect(asked.filter((id) => id === "ann")).toHaveLength(1);
});

test("a request that ends early leaves nobody waiting for the answer it asked for", async () => {
  expect(await ask("gone", "bob")).toBe(200);
  expect(await ask("who", "bob")).toEqual(identity("bob"));
});

test("what an agent did is told again after its request is over", async () => {
  expect(await ask("did", "cyd")).toBe(200);
  await vi.waitFor(() => expect(told).toHaveLength(2), 20_000);
  expect(told[1]).toEqual(told[0]);
  expect(told[0]).toMatchObject({ actions: [{ person: "cyd", action: "create_site" }] });
});
