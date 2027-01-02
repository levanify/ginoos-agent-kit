import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { pretendPeople } from "@agent-access/client/testing";
import { atEnd } from "@miso-agent-stack/testing";
import type { Browser, Page } from "@playwright/test";
import type { TestContext } from "vitest";
import { demoBoard } from "../../src/demo.ts";
import { application } from "../../src/http.ts";
import { openKanban } from "../support.ts";
import { newPage } from "./chrome.ts";

type Answer = (request: Request) => Promise<Response>;
/** What a host does that has a server of its own. */
const serverOf = (answer: Answer) =>
  createServer(async (asked, response) => {
    const { method = "GET", url = "/", headers } = asked;
    const said = await answer(
      new Request(`http://${headers.host}${url}`, {
        method,
        headers: Object.entries(headers).map(([name, value]): [string, string] => [
          name,
          String(value),
        ]),
        ...(method === "POST" ? { body: await buffer(asked) } : {}),
      }),
    );
    response.writeHead(said.status, [...said.headers].flat());
    response.end(Buffer.from(await said.arrayBuffer()));
  }).listen(0, "127.0.0.1");

/** The demo board on a free port, with Ana and Ben. */
export async function board(t: TestContext, browser: Browser) {
  let answer: Answer = async () => new Response(null, { status: 503 });
  const server = serverOf((request) => answer(request));
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const origin = "http://127.0.0.1:" + port;
  const people = pretendPeople({
    origin,
    resource: origin + "/mcp",
    scopes: ["read", "write"],
  });
  const org = people.organization("Studio");
  const ana = people.person("Ana Park", org),
    ben = people.person("Ben Lee", org);
  const other = people.organization("Other");
  people.person("Other team", other);
  const db = await openKanban(t);
  const actor = { id: ana.id, name: "Ana Park" };
  const members = [actor, { id: ben.id, name: "Ben Lee" }];
  const session = { organization: org, members, admin: false, write: true };
  const w = db.for({ ...session, actor });
  const forBen = db.for({ ...session, actor: { id: ben.id, name: "Ben Lee" } });
  await w.commit(demoBoard(Date.now(), ana.id));
  answer = application(db, people, origin).fetch;
  atEnd(t, () => server.close());
  async function as(person: { cookie: string }, prepare = async (_page: Page) => {}) {
    const page = await newPage(t, browser);
    await prepare(page);
    const [name = "", value = ""] = person.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin }]);
    await page.goto(origin);
    await page.locator(".lane").first().waitFor();
    return page;
  }
  return { origin, people, org, other, ana, ben, as, w, forBen };
}
export const on = (page: Page) => ({
  button: (name: string) => page.getByRole("button", { name, exact: true }),
  field: (name: string) => page.getByLabel(name, { exact: true }),
  /** For a list or a long text, whose content counts as part of its label. */
  input: (name: string) => page.locator(`dialog [name=${name}]`),
});
