/** What somebody typed is saved once, as theirs, and never lost. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { local, organizations } from "../crew.ts";
import {
  add,
  comeBack,
  edit,
  find,
  launch,
  save,
  signIn,
  visit,
} from "../desk.ts";

test("saving again after the answer was lost saves once, and something else is saved as well", async (t) => {
  const browser = await launch(t);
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
  const browser = await launch(t);
  const { access, agent, url } = await organizations(t);
  const team = access.organization("Team");
  const [alex, pat] = [access.person("Alex", team), access.person("Pat", team)];
  const { api } = agent(alex, team);
  await api.create("companies", { name: "Lumen" });
  const { page, errors } = await visit(browser, url, alex.cookie);
  const signedIn = ({ cookie }: { cookie: string }) =>
    signIn(page.context(), url, cookie);
  const title = page.getByLabel("Title");
  const ended = page.getByText("Your session ended");

  await page.locator("aside").getByText("Companies").click();
  await page.locator("article").getByText("Lumen").waitFor();
  await add(page, "interaction");
  await title.fill("Call with Noor");
  await page.context().clearCookies();
  await comeBack(page);
  await ended.waitFor();
  assert.equal(await title.inputValue(), "Call with Noor");
  // What others wrote is not left on the screen.
  assert.equal(await page.locator("article").count(), 0);
  assert.equal(await page.locator("aside").count(), 0);
  // Saving before they signed in keeps it as well.
  await page.getByText("Save interaction").click();
  await comeBack(page);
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
  await comeBack(page);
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
  await comeBack(page);
  await page.locator("aside").getByText("Pat").waitFor();
  assert.equal(await page.locator("dialog").count(), 0);

  // Without a form there is nothing to keep, and the page leads to the sign-in.
  await page.context().clearCookies();
  await comeBack(page);
  await page.waitForURL(/\/access\/signin/, { waitUntil: "commit" });
  assert.deepEqual(errors, []);
});
