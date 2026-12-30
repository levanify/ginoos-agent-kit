import { chromium } from "@playwright/test";
import { serve } from "@hono/node-server";
import { pretendPeople } from "@agent-access/client/testing";
import { Kanban } from "../dist/index.js";
import { application } from "../dist/http.js";
import { seed } from "../dist/demo.js";
import assert from "node:assert/strict";
const origin = "http://127.0.0.1:14600";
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
seed(
  db.for({
    organization: org,
    actor: { id: ana.id, name: "Ana Park" },
    members: [{ id: ana.id, name: "Ana Park" }],
    admin: false,
    write: true,
  }),
  ana.id,
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const server = serve({
  hostname: "127.0.0.1",
  port: 14600,
  fetch: application(db, people, origin).fetch,
});
async function login(page, person) {
  const [name, value] = person.cookie.split("=");
  await page.context().addCookies([{ name, value, url: origin }]);
  await page.goto(origin);
}
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
page.setDefaultTimeout(4000);
page.on("pageerror", (error) => console.log("Error", error));
page.on("console", (m) => {
  if (m.type() === "error") console.log(m.text());
});
const button = (name) => page.getByRole("button", { name, exact: true });
const field = (name) => page.getByLabel(name, { exact: true });
try {
  await login(page, ana);
  await page.locator(".lane").first().waitFor();
  await page.screenshot({ path: "/tmp/board.png" });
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
  await button("Close").click();
  await button("Filter").click();
  await page.locator("[name=priority]").selectOption("urgent");
  await button("Apply filters").click();
  await card.waitFor();
  await button("Clear").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "/tmp/mobile.png" });
  await button("Toggle navigation").click();
  await button("New project").click();
  await field("Project name").fill("Browser project");
  await page.locator("[name=key]").fill("TEST");
  await button("Create project").click();
  await page.getByRole("heading", { name: "Browser project" }).waitFor();
  const teammate = await browser.newPage();
  await login(teammate, ben);
  await teammate
    .getByRole("button", { name: /Inbox ·/ })
    .click({ timeout: 5000 });
  await teammate.locator("dialog .card").first().click();
  await teammate.getByText("From browser").waitFor({ timeout: 5000 });
  assert.equal(await teammate.locator("[name=assignee]").inputValue(), ben.id);
  console.log("Browser passed");
} catch (err) {
  console.log((await page.locator("body").innerText()).slice(-550));
  throw err;
} finally {
  await browser.close();
  server.close();
  db.close();
}
