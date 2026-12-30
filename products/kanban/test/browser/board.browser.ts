import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { serve } from "@hono/node-server";
import type { Page } from "@playwright/test";
import { pretendPeople } from "@agent-access/client/testing";
import { seed } from "../../dist/demo.js";
import { application } from "../../dist/http.js";
import { Kanban } from "../../dist/index.js";
import { chrome, newPage } from "./chrome.ts";

/** The demo board on a free port, with Ana and Ben. */
async function board(t: TestContext) {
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
  people.person("Other team", people.organization("Other"));
  const db = new Kanban();
  const actor = { id: ana.id, name: "Ana Park" };
  const w = db.for({
    organization: org,
    actor,
    members: [actor],
    admin: false,
    write: true,
  });
  seed(w, ana.id);
  answer = application(db, people, origin).fetch;
  t.after(() => {
    server.close();
    db.close();
  });
  const browser = await chrome(t);
  async function as(person: { cookie: string }) {
    const page = await newPage(t, browser);
    const [name = "", value = ""] = person.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin }]);
    await page.goto(origin);
    await page.locator(".lane").first().waitFor();
    return page;
  }
  return { ana, ben, as, w };
}
const on = (page: Page) => ({
  button: (name: string) => page.getByRole("button", { name, exact: true }),
  field: (name: string) => page.getByLabel(name, { exact: true }),
});

test("a task is made, moved, filtered and seen by its assignee", async (t) => {
  const { ana, ben, as, w } = await board(t);
  const page = await as(ana);
  const { button, field } = on(page);
  await button("New task").click();
  await field("Title").fill("First issue");
  assert.equal(await page.locator("[name=assignee] option").count(), 3);
  await page.locator("[name=assignee]").selectOption(ben.id);
  await page.locator("[name=priority]").selectOption("urgent");
  await field("Deadline").fill("2030-01-02");
  await field("Comment").fill("From browser");
  await button("Add checklist item").click();
  await page.getByPlaceholder("Checklist item").fill("Update guide");
  await button("Create task").click();
  const card = page.locator(".card").filter({ hasText: "First issue" });
  await card.dragTo(page.locator('[data-column="doing"] header'));
  await page
    .locator('[data-column="doing"] .card')
    .filter({ hasText: "First issue" })
    .click();
  await page.getByText("From browser").waitFor();
  const [task] = w.search({ text: "First issue" });
  assert.deepEqual(
    [task?.column, task?.assignee, task?.priority, task?.due, task?.checklist],
    [
      "doing",
      ben.id,
      "urgent",
      "2030-01-02",
      [{ title: "Update guide", done: false }],
    ],
  );
  await button("Close").click();
  await button("Filter").click();
  await page.locator("[name=priority]").selectOption("urgent");
  await button("Apply filters").click();
  assert.equal(await page.locator(".card").count(), 2);
  await button("Clear").click();
  const teammate = await as(ben);
  await teammate.getByRole("button", { name: /Inbox ·/ }).click();
  await teammate.locator("dialog .card").first().click();
  await teammate.getByText("From browser").waitFor();
  assert.equal(await teammate.locator("[name=assignee]").inputValue(), ben.id);
});

test("a project is made on a phone", async (t) => {
  const { ana, as } = await board(t);
  const page = await as(ana);
  const { button, field } = on(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Toggle navigation").click();
  await button("New project").click();
  await field("Project name").fill("Browser project");
  await page.locator("[name=key]").fill("TEST");
  await button("Create project").click();
  await page.getByRole("heading", { name: "Browser project" }).waitFor();
});

test("text of people is never markup", async (t) => {
  const { ana, as, w } = await board(t);
  const text = `<img src="x" alt='y'> & more`;
  w.commit({
    project: "BETA",
    edits: [
      { type: "configure", name: text },
      {
        type: "create",
        column: "todo",
        fields: { title: text, description: text, labels: [text] },
      },
      { type: "comment", task: "BETA-13", body: text },
    ],
  });
  const page = await as(ana);
  await page.getByRole("heading", { name: text }).waitFor();
  await page.locator('[data-value="BETA-13"]').click();
  assert.equal(await on(page).field("Title").inputValue(), text);
  assert.equal(await page.locator("dialog article p").innerText(), text);
  assert.equal(await page.locator("img").count(), 0);
});

test("a stale edit says so and keeps what was typed", async (t) => {
  const { ana, as, w } = await board(t);
  const page = await as(ana);
  await page.locator('[data-value="BETA-1"]').click();
  await on(page).field("Title").fill("Mine");
  w.commit({
    project: "BETA",
    edits: [{ type: "comment", task: "BETA-1", body: "Meanwhile" }],
  });
  await on(page).button("Save changes").click();
  await page.getByText("Project changed. Reload before retrying.").waitFor();
  assert.equal(await on(page).field("Title").inputValue(), "Mine");
});
