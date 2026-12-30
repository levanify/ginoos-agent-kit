/** The page in a real browser: once for a local member, once for people of Agent Access. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { CrmClient } from "../../src/client.ts";
import { seed } from "../../src/demo.ts";
import { first, local, organizations } from "../crew.ts";

const { CHROMIUM, SCREENSHOTS } = process.env;

/** Opens a page, and fails the test if a script on it did. */
async function visit(browser: Browser, url: string, cookie?: string) {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 920 },
  });
  if (cookie) {
    const [name = "", ...value] = (cookie.split(";")[0] ?? "").split("=");
    await context.addCookies([{ name, value: value.join("="), url }]);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  return { page, errors };
}
/** Keeps what the page looks like, when SCREENSHOTS names a folder. */
async function picture(page: Page, name: string) {
  if (SCREENSHOTS)
    await page.screenshot({ path: `${SCREENSHOTS}/${name}.png` });
}
async function add(page: Page, kind: string) {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.locator(".dropdown").getByText(kind, { exact: true }).click();
}
async function save(page: Page, kind: string) {
  await page.getByText(`Save ${kind}`, { exact: true }).click();
  await page.locator("dialog").waitFor({ state: "detached" });
}
async function find(page: Page, name: string) {
  await page.getByPlaceholder("Search your workspace").fill(name);
  await page.locator("article").getByText(name).first().click();
}
const edit = (page: Page) => page.getByText("Edit", { exact: true }).click();

test("a local member works with every kind of record", async (t) => {
  const browser = await chromium.launch(
    CHROMIUM ? { executablePath: CHROMIUM } : {},
  );
  t.after(() => browser.close());
  const { db, a, b, api, url } = await local(t);
  await seed(db, a.id);
  const { page, errors } = await visit(browser, `${url}/#token=${a.token}`);
  await page.getByText("My follow-ups").waitFor();
  assert.equal(new URL(page.url()).hash, "");
  // No other site can show the page inside its own, and nothing but its own scripts run on it.
  const policy =
    (await fetch(url)).headers.get("content-security-policy") ?? "";
  assert.match(policy, /default-src 'self'.*frame-ancestors 'none'/);
  await picture(page, "local");

  await page.getByText("Log interaction").click();
  await page.getByLabel("Title").fill("Intro conversation");
  await page.getByLabel("People").selectOption({ label: "Noor Khan" });
  await page.getByLabel("Create a follow-up").check();
  await page.getByLabel("Next action").fill("Review contract");
  await save(page, "interaction");
  await page.getByLabel("Complete Review contract").click();
  await page.getByText("Follow-up completed").waitFor();
  await page.reload();
  await find(page, "Review contract");
  await page.getByText("Done", { exact: true }).waitFor();
  await edit(page);
  await page.getByLabel("Title").fill("Review new contract");
  await save(page, "follow-up");
  assert.equal((await api.list("tasks", { q: "Review new" })).total, 1);

  await find(page, "Intro conversation");
  await page.getByText("+ Follow-up", { exact: true }).click();
  await page.getByLabel("Title").fill("Personal notes");
  await page.getByLabel("Private to me").check();
  await save(page, "follow-up");
  assert.equal((await api.list("tasks", { q: "Personal" })).total, 1);
  const peer = new CrmClient(url, b.token);
  assert.equal((await peer.list("tasks", { q: "Personal" })).total, 0);

  await api.create("people", { name: "José García" });
  await page.reload();
  await page.getByPlaceholder("Search your workspace").fill("garcia jose");
  await page.locator("article").getByText("José García").waitFor();

  // Editing the notes must not round the time or lose its zone.
  const occurredAt = "2027-02-05T09:15:42.175+03:00";
  const timed = await api.create("interactions", {
    name: "Timed meeting",
    occurredAt,
    channel: "Meeting",
  });
  await page.reload();
  await find(page, "Timed meeting");
  await edit(page);
  // Somebody else was faster: the form says so, and takes the new revision only when asked.
  await api.update("interactions", timed.id, 1, { name: "Timed call" });
  await page.getByLabel("Notes", { exact: true }).fill("New meeting minutes");
  await page.getByText("Save interaction").click();
  await page.locator("dialog [role=alert]").waitFor();
  await page.getByText("New revision · reload record").click();
  await edit(page);
  await page.getByLabel("Notes", { exact: true }).fill("New meeting minutes");
  await save(page, "interaction");
  const saved = await api.get("interactions", timed.id);
  assert.deepEqual(
    [saved.occurredAt, saved.name, saved.notes],
    [occurredAt, "Timed call", "New meeting minutes"],
  );
  await find(page, "Timed call");
  await page.getByText("History", { exact: true }).click();
  await page.getByText("v3 · Alex").waitFor();
  await page.getByLabel("Close", { exact: true }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Navigation", { exact: true }).click();
  await page.getByText("Pipeline", { exact: true }).click();
  await page.getByText("Discovery", { exact: false }).first().waitFor();
  assert.ok(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    "A narrow page must not scroll sideways",
  );
  await add(page, "company");
  await page.getByLabel("Company name").fill("Sample partners");
  await save(page, "company");
  await add(page, "person");
  await page.getByLabel("Full name").fill("Sample partner");
  await page.getByLabel("Company").selectOption({ label: "Sample partners" });
  await save(page, "person");
  await add(page, "deal");
  await page.getByLabel("Title").fill("Renewal 2027");
  await page.getByLabel("Company").selectOption({ label: "Sample partners" });
  await page.getByLabel("Value").fill("1234.56");
  await save(page, "deal");
  await page.getByText("Renewal 2027").click();
  await edit(page);
  await page.getByLabel("Stage").selectOption({ label: "Qualified" });
  await save(page, "deal");
  const deal = first((await api.list("deals", { q: "Renewal" })).items);
  assert.deepEqual([deal.amount, deal.stage], [123456, "Qualified"]);

  await page.getByLabel("Navigation", { exact: true }).click();
  await page.locator("aside").getByText("People", { exact: true }).click();
  await page.getByText("Import CSV").click();
  await page.getByLabel("CSV file").setInputFiles({
    name: "people.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,email,company\nIda Import,ida@example.com,\n"),
  });
  await page.getByText("Import 1 new people").click();
  await page.getByText("Import complete").waitFor();
  assert.equal((await api.list("people", { q: "Ida" })).total, 1);

  await page.getByLabel("Navigation", { exact: true }).click();
  await page.getByTitle("Sign out").click();
  await page.getByLabel("Access token").fill(b.token);
  await page.getByText("Sign in", { exact: true }).click();
  await page.getByText("Welcome back, Pat").waitFor();
  assert.deepEqual(errors, []);
});

test("somebody of two organizations switches between them, and is out when they leave", async (t) => {
  const browser = await chromium.launch(
    CHROMIUM ? { executablePath: CHROMIUM } : {},
  );
  t.after(() => browser.close());
  const { access, agent, url } = await organizations(t);
  const team = access.organization("Team");
  const rival = access.organization("Rival");
  const robin = access.person("Robin", team, rival);
  await agent(robin, team).api.create("companies", { name: "Lumen" });
  await agent(robin, rival).api.create("companies", { name: "Another" });

  const { page, errors } = await visit(browser, url, robin.cookie);
  const companies = page.locator("aside").getByText("Companies");
  await companies.click();
  await page.getByText("Lumen").waitFor();
  assert.equal(await page.getByText("Another").count(), 0);
  await picture(page, "access");
  await page.getByLabel("Organization").selectOption({ label: "Rival" });
  await companies.click();
  await page.getByText("Another").waitFor();
  assert.equal(await page.getByText("Lumen").count(), 0);
  await add(page, "company");
  await page.getByLabel("Company name").fill("From the browser");
  await save(page, "company");
  const names = (await agent(robin, rival).api.workspace()).companies.map(
    ({ name }) => name,
  );
  assert.deepEqual(names.sort(), ["Another", "From the browser"]);

  // The page goes on in the organization that is left, and shows nothing without one.
  access.leave(robin.id, rival);
  await page.reload();
  await companies.click();
  await page.getByText("Lumen").waitFor();
  access.leave(robin.id, team);
  await page.reload();
  await page.locator(".login [role=alert]").waitFor();
  assert.equal(await page.getByLabel("Access token").count(), 0);
  assert.equal(await page.getByText("Lumen").count(), 0);
  assert.deepEqual(errors, []);
});

test("saving again after the answer was lost saves once, and something else is saved as well", async (t) => {
  const browser = await chromium.launch(
    CHROMIUM ? { executablePath: CHROMIUM } : {},
  );
  t.after(() => browser.close());
  const { a, api, url } = await local(t);
  const { page, errors } = await visit(browser, `${url}/#token=${a.token}`);
  /** The server does the next write, and the page never hears of it. */
  const lose = () => {
    let lost = false;
    return page.route("**/v1/**", async (route) => {
      if (lost || route.request().method() === "GET") return route.fallback();
      lost = true;
      await route.fetch();
      await route.abort();
    });
  };
  const problem = page.locator("dialog [role=alert]");
  const names = async () =>
    (await api.list("interactions")).items.map(({ name }) => name);

  await add(page, "interaction");
  await page.getByLabel("Title").fill("Call with Noor");
  await page.getByLabel("Create a follow-up").check();
  await page.getByLabel("Next action").fill("Send terms");
  await lose();
  await page.getByText("Save interaction").click();
  await problem.waitFor();
  await save(page, "interaction");
  assert.deepEqual(await names(), ["Call with Noor"]);
  assert.equal((await api.list("tasks")).total, 1);

  // An edit that was saved unnoticed is not a conflict with itself.
  await find(page, "Call with Noor");
  await edit(page);
  await page.getByLabel("Title").fill("Call with Noor Khan");
  await lose();
  await page.getByText("Save interaction").click();
  await problem.waitFor();
  await save(page, "interaction");
  const [call] = (await api.list("interactions")).items;
  assert.deepEqual([call?.name, call?.version], ["Call with Noor Khan", 2]);

  // Other content is another record, and so is the same content in another form.
  await add(page, "company");
  await page.getByLabel("Company name").fill("Lumen");
  await lose();
  await page.getByText("Save company").click();
  await problem.waitFor();
  await page.getByLabel("Company name").fill("Arcadia");
  await save(page, "company");
  await add(page, "company");
  await page.getByLabel("Company name").fill("Arcadia");
  await save(page, "company");
  const { items } = await api.list("companies");
  assert.deepEqual(
    items.map(({ name }) => name),
    ["Arcadia", "Arcadia", "Lumen"],
  );
  assert.deepEqual(errors, []);
});

test("a form that somebody fills in stays when their session ends, and is saved after they sign in", async (t) => {
  const browser = await chromium.launch(
    CHROMIUM ? { executablePath: CHROMIUM } : {},
  );
  t.after(() => browser.close());
  const { access, agent, url } = await organizations(t);
  const team = access.organization("Team");
  const [alex, pat] = [access.person("Alex", team), access.person("Pat", team)];
  const { api } = agent(alex, team);
  await api.create("companies", { name: "Lumen" });
  const { page, errors } = await visit(browser, url, alex.cookie);
  const signedIn = async ({ cookie }: { cookie: string }) => {
    const [name = "", ...value] = (cookie.split(";")[0] ?? "").split("=");
    await page.context().addCookies([{ name, value: value.join("="), url }]);
  };
  /** Somebody comes back to the page, and it asks for news. */
  const comeBack = () =>
    page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const title = page.getByLabel("Title");
  const ended = page.getByText("Your session ended");

  await page.locator("aside").getByText("Companies").click();
  await page.locator("article").getByText("Lumen").waitFor();
  await add(page, "interaction");
  await title.fill("Call with Noor");
  await page.context().clearCookies();
  await comeBack();
  await ended.waitFor();
  assert.equal(await title.inputValue(), "Call with Noor");
  // What others wrote is not left on the screen.
  assert.equal(await page.locator("article").count(), 0);
  assert.equal(await page.locator("aside").count(), 0);
  // Saving before they signed in keeps it as well.
  await page.getByText("Save interaction").click();
  await comeBack();
  await ended.waitFor();
  assert.equal(await title.inputValue(), "Call with Noor");
  // The way to the sign-in is another tab, so that the form stays.
  const link = page.getByRole("link", { name: "Sign in" });
  const [tab] = await Promise.all([
    page.context().waitForEvent("page"),
    link.click(),
  ]);
  await tab.waitForURL(/\/access\/signin/).catch(() => {});
  assert.match(tab.url(), /\/access\/signin/);
  await tab.close();

  await signedIn(alex);
  await comeBack();
  await page.locator("aside").waitFor();
  assert.equal(await ended.count(), 0);
  await save(page, "interaction");
  const { items } = await api.list("interactions");
  assert.deepEqual(
    items.map(({ name }) => name),
    ["Call with Noor"],
  );

  // Somebody else who signs in does not get what the first one wrote.
  await add(page, "interaction");
  await title.fill("Private thoughts");
  await signedIn(pat);
  await comeBack();
  await page.locator("aside").getByText("Pat").waitFor();
  assert.equal(await page.locator("dialog").count(), 0);

  // Without a form there is nothing to keep, and the page leads to the sign-in.
  await page.context().clearCookies();
  await comeBack();
  await page.waitForURL(/\/access\/signin/, { waitUntil: "commit" });
  assert.deepEqual(errors, []);
});
