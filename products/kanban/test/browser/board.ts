import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { serve } from "@hono/node-server";
import type { Browser, Page } from "@playwright/test";
import { pretendPeople } from "@agent-access/client/testing";
import { seed } from "../../dist/demo.js";
import { application } from "../../dist/http.js";
import { Kanban } from "../../dist/index.js";
import { newPage } from "./chrome.ts";

/** The demo board on a free port, with Ana and Ben. */
export async function board(t: TestContext, browser: Browser) {
  let answer: (request: Request) => Response | Promise<Response> = () =>
    new Response(null, { status: 503 });
  const server = serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => answer(request),
  });
  if (!server.listening) await once(server, "listening");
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
  const db = new Kanban();
  const actor = { id: ana.id, name: "Ana Park" };
  const members = [actor, { id: ben.id, name: "Ben Lee" }];
  const session = { organization: org, members, admin: false, write: true };
  const w = db.for({ ...session, actor });
  const forBen = db.for({ ...session, actor: { id: ben.id, name: "Ben Lee" } });
  seed(w, ana.id);
  answer = application(db, people, origin).fetch;
  t.after(() => {
    server.close();
    db.close();
  });
  async function as(
    person: { cookie: string },
    prepare = async (_page: Page) => {},
  ) {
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
