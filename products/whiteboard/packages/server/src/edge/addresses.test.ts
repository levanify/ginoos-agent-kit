/** No other spelling of an address reaches a route or goes around a check, and nothing secret is in the log. */
import { inspect } from "node:util";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { crew } from "../crew.ts";
import { opened, openedOnDatabase } from "../opened.testing.ts";

const origin = "http://localhost:4400",
  staff = crew(origin),
  ann = staff.join("ann"),
  { app, close } = await opened({ origin, people: staff.people });
afterAll(close);
afterEach(() => void vi.restoreAllMocks());
const program = { Authorization: `Bearer ${staff.people.allow(ann.id)}` },
  page = { Cookie: ann.cookie, Origin: origin };
/** The address as it was written. Only `new URL` takes dots out of it, as every browser does. */
const ask = (path: string, method: string, headers: Record<string, string> = {}) =>
  app.request(new Request(`${origin}${path}`, { method, headers }));

test("an address in another spelling is not there, for whoever asks", async () => {
  expect((await ask("/v1/boards", "GET", program)).status).toBe(200);
  expect((await ask("/api/boards", "GET", page)).status).toBe(200);
  expect((await ask("/api/me", "GET", page)).status).toBe(200);
  const others = {
    program: [
      ...[
        "/V1/boards",
        "/v1/Boards",
        "/v1//boards",
        "//v1/boards",
        "/%761/boards",
        "/v1%2Fboards",
        "/v1/boards/",
      ],
      ...[
        "/v1/%62oards",
        "/v1;/boards",
        "/v1/boards;a",
        "/V1/openapi.json",
        "/v1//openapi.json",
        "/%761/openapi.json",
      ],
    ],
    page: [
      ...[
        "/API/boards",
        "/api//boards",
        "//api/boards",
        "/%61pi/boards",
        "/api%2Fboards",
        "/api/boards/",
      ],
      ...[
        "/api;/boards",
        "/api/%62oards",
        "/API/me",
        "/api/me/",
        "/%61pi/me",
        "/api//me",
        "/api/%6De",
      ],
    ],
    mcp: ["/MCP", "/mcp/", "//mcp", "/%6Dcp", "/mcp;a"],
    signingIn: ["/ACCESS/signin", "//access/signin", "/%61ccess/signin", "/access%2Fsignin"],
    all: ["/Healthz", "/healthz/", "/%68ealthz", "/FONTS/none.ttf"],
  };
  for (const [kind, paths] of Object.entries(others))
    for (const path of paths)
      for (const method of ["GET", "POST", "DELETE"])
        for (const headers of [{}, kind === "program" || kind === "mcp" ? program : page])
          expect([401, 403, 404], `${method} ${path}`).toContain(
            (await ask(path, method, headers)).status,
          );
});
test("a page on another site changes nothing with a cookie, however it spells the address", async () => {
  const boards = async () => (await ask("/api/boards", "GET", page)).text(),
    before = await boards(),
    headers = { ...page, Origin: "https://evil.example", "Content-Type": "application/json" };
  const paths = [
    "/api/boards",
    "/API/boards",
    "/api//boards",
    "//api/boards",
    "/%61pi/boards",
    "/api/%62oards",
  ];
  for (const path of [...paths, "/api/../api/boards", "/x/%2e%2e/api/boards"])
    expect([403, 404], path).toContain(
      (
        await app.request(
          new Request(`${origin}${path}`, { method: "POST", headers, body: '{"title":"Theirs"}' }),
        )
      ).status,
    );
  expect(await boards()).toBe(before);
});
test("a request goes through the same checks behind another server, which hands it on as it is", async () => {
  const lines = await app.fetch(new Request(`${origin}/api/boards/a_none/live`, { headers: page })),
    [first] = await lines.text().then((said) => said.split("\n\n"));
  expect(lines.headers.get("Content-Type")).toBe("text/event-stream");
  expect(first).toBe('data: {"kind":"closed","why":"no_access"}');
  const handle = async (request: Request) =>
      new URL(request.url).pathname === "/access/signin"
        ? new Response(`Hello ${await request.text()}`)
        : null,
    server = await opened({ origin, people: { ...staff.people, handle } }),
    form = (sent: string) => new Request(`${origin}/access/signin`, { method: "POST", body: sent });
  expect(await (await server.app.fetch(form("ann"))).text()).toBe("Hello ann");
  expect((await server.app.fetch(form("a".repeat(65 * 1024)))).status).toBe(413);
  await server.close();
});
test("a request that breaks off in the middle is refused, and is no fault of the server", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const [path, headers] of [
    ["/api/boards", page],
    ["/v1/boards", program],
  ] as const) {
    const body = new ReadableStream({
      start: (stream) => stream.enqueue(new TextEncoder().encode('{"title":')),
      pull: (stream) => stream.error(new Error("The other side went away")),
    });
    const sent = { method: "POST", headers, body, duplex: "half" };
    const reply = await app.request(new Request(`${origin}${path}`, sent));
    expect([path, reply.status, await reply.json()]).toEqual([
      path,
      400,
      { refused: "invalid", message: "The request ended too early. Send it again" },
    ]);
  }
  expect(logged).not.toHaveBeenCalled();
});
test("what somebody wrote is neither in the log nor in the answer when the database fails", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => undefined),
    server = await openedOnDatabase({ origin, people: staff.people });
  await server.db.run("ALTER TABLE boards RENAME TO gone");
  const secret = "very-secret-words",
    body = JSON.stringify({ title: secret });
  const answers = [
    await server.app.request(`/api/boards?text=${secret}`, { method: "POST", headers: page, body }),
    await server.app.request("/v1/boards", { method: "POST", headers: program, body }),
  ];
  for (const answer of answers) {
    expect(answer.status).toBe(500);
    expect(await answer.json()).toMatchObject({ message: "Something went wrong here. Try again" });
  }
  await server.close();
  const lines = said.mock.calls
    .map((all) => all.map((one) => inspect(one, { depth: 9 })).join(" "))
    .join("\n");
  expect(lines).toContain("POST /api/boards failed:");
  expect(lines).toContain("POST /v1/boards failed:");
  expect(lines).not.toContain(secret);
});
