import { chromium } from "playwright";
import assert from "node:assert/strict";
import { Store } from "../dist/src/store.js";
import { serve } from "../dist/src/server.js";
import { seed } from "../dist/src/demo.js";
const db = new Store(":memory:");
const { token } = db.add("Alex Morgan");
seed(db, token);
const server = serve(db);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 920 },
  });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(
    "http://127.0.0.1:" + server.address().port + "/#token=" + token,
  );
  await page.getByText("My follow-ups").waitFor();
  if (process.env.SCREENSHOT)
    await page.screenshot({ path: process.env.SCREENSHOT });
  await page.getByText("Log interaction").click();
  await page.getByLabel("Title").fill("Intro conversation");
  await page.getByLabel("People").selectOption({ label: "Noor Khan" });
  await page.getByLabel("Create a follow-up").check();
  await page.getByLabel("Next action").fill("Review contract");
  await page.getByText("Save interaction").click();
  await page.getByText("Review contract").first().waitFor();
  await page.getByLabel("Complete Review contract").click();
  await page.getByText("Follow-up completed").waitFor();
  await page.reload();
  await page.getByPlaceholder("Search your workspace").fill("Review contract");
  await page.getByText("Review contract").click();
  await page.getByText("Done", { exact: true }).waitFor();
  await page.getByText("Edit", { exact: true }).click();
  await page.getByLabel("Title").fill("Review new contract");
  await page.getByText("Save follow-up").click();
  await page.getByText("Saved").waitFor();
  assert.ok(db.run(token, "GET", "/tasks?q=Review+new").total);
  await page
    .getByPlaceholder("Search your workspace")
    .fill("Intro conversation");
  await page.getByText("Intro conversation").click();
  await page.getByText("+ Follow-up", { exact: true }).click();
  await page.getByLabel("Title").fill("Personal notes");
  await page.getByLabel("Private to me").check();
  await save("follow-up");
  const peer = db.add("Pat").token;
  assert.equal(db.run(token, "GET", "/tasks?q=Personal").total, 1);
  assert.equal(db.run(peer, "GET", "/tasks?q=Personal").total, 0);
  const time = "2027-02-05T09:15:42.175+03:00";
  const item = db.run(token, "POST", "/interactions", {
    name: "Timed meeting",
    occurredAt: time,
    channel: "Meeting",
  });
  await page.reload();
  await page.getByPlaceholder("Search your workspace").fill("Timed meeting");
  await page.getByText("Timed meeting").click();
  await page.getByText("Edit", { exact: true }).click();
  await page.getByLabel("Notes", { exact: true }).fill("New meeting minutes");
  await save("interaction");
  assert.equal(
    db.run(token, "GET", "/interactions/" + item.id).occurredAt,
    time,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Navigation", { exact: true }).click();
  await page.getByText("Pipeline", { exact: true }).click();
  await page.getByText("Discovery", { exact: false }).first().waitFor();
  assert.equal(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    true,
  );
  async function add(kind) {
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.locator(".dropdown").getByText(kind, { exact: true }).click();
  }
  async function save(kind) {
    await page.getByText("Save " + kind, { exact: true }).click();
    await page.locator("dialog").waitFor({ state: "detached" });
  }
  await add("company");
  await page.getByLabel("Company name").fill("Sample partners");
  await save("company");
  await add("person");
  await page.getByLabel("Full name").fill("Sample partner");
  await page.getByLabel("Company").selectOption({ label: "Sample partners" });
  await save("person");
  await add("deal");
  await page.getByLabel("Title").fill("Renewal 2027");
  await page.getByLabel("Company").selectOption({ label: "Sample partners" });
  await page.getByLabel("Value").fill("1234.56");
  await save("deal");
  await page.getByText("Renewal 2027").click();
  await page.getByText("Edit", { exact: true }).click();
  await page.getByLabel("Stage").selectOption({ label: "Qualified" });
  await save("deal");
  const deal = db.run(token, "GET", "/deals?q=Renewal").items[0];
  assert.equal(deal.amount, 123456);
  assert.equal(deal.stage, "Qualified");
  assert.deepEqual(errors, []);
  console.log("Browser smoke passed");
} finally {
  await browser.close();
  server.close();
  db.db.close();
}
