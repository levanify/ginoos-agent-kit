/** What somebody typed is saved once, as theirs, and never lost. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright";
import { CrmClient } from "../../src/client.ts";
import { first, local, organizations } from "../crew.ts";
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

/** Clicks on save, and no answer comes. The server did it, unless the request never `arrives`. */
const lose = async (page: Page, kind: string, arrives = true) => {
  let lost = false;
  await page.route("**/v1/**", async (route) => {
    if (lost || route.request().method() === "GET") return route.fallback();
    lost = true;
    if (arrives) await route.fetch();
    await route.abort();
  });
  await page.getByText(`Save ${kind}`, { exact: true }).click();
  await page.getByRole("alert").waitFor();
};
const names = (items: { name: string }[]) => items.map(({ name }) => name);

test("saving again after the answer was lost saves once, also when something was corrected since", async (t) => {
  const browser = await launch(t);
  const { a, api, url } = await local(t);
  const { page, errors } = await visit(browser, `${url}/#token=${a.token}`);
  await add(page, "interaction");
  await page.getByLabel("Title").fill("Call with Noor");
  await page.getByLabel("Create a follow-up").check();
  await page.getByLabel("Next action").fill("Send terms");
  await lose(page, "interaction");
  // What a record cannot change any more is refused, and not left out without a word.
  await page.getByLabel("Private to me").check();
  await page.getByText("Save interaction").click();
  await page.getByText("saved already, and others can see it").waitFor();
  await page.getByLabel("Private to me").uncheck();
  await page.getByLabel("Next action").fill("Send the terms");
  await page.getByText("Save interaction").click();
  await page.getByText("saved already").waitFor();
  await page.getByLabel("Next action").fill("Send terms");
  await save(page, "interaction");
  const { items: calls } = await api.list("interactions");
  assert.deepEqual(
    calls.map(({ name, version }) => [name, version]),
    [["Call with Noor", 1]],
  );
  assert.equal((await api.list("tasks")).total, 1);

  // An edit that was saved unnoticed is not a conflict with itself.
  await find(page, "Call with Noor");
  await edit(page);
  await page.getByLabel("Title").fill("Call with Noor Khan");
  await lose(page, "interaction");
  await page.getByLabel("Notes").fill("She asked for terms");
  await save(page, "interaction");
  const [call] = (await api.list("interactions")).items;
  assert.deepEqual(
    [call?.name, call?.notes, call?.version],
    ["Call with Noor Khan", "She asked for terms", 3],
  );

  // A typing error that was saved unnoticed is corrected, and the same content in another form is another record.
  await add(page, "company");
  await page.getByLabel("Company name").fill("Arcadai");
  await lose(page, "company");
  await page.getByLabel("Company name").fill("Arcadia");
  await save(page, "company");
  assert.deepEqual(names((await api.list("companies")).items), ["Arcadia"]);
  await add(page, "company");
  await page.getByLabel("Company name").fill("Arcadia");
  await save(page, "company");
  assert.equal((await api.list("companies")).total, 2);
  assert.deepEqual(errors, []);
});

test("what is put back after the answer was lost is put back in the record", async (t) => {
  const browser = await launch(t);
  const { a, api, url } = await local(t);
  const occurredAt = "2026-03-02T01:00:07.000Z";
  const call = await api.create("interactions", {
    name: "Call",
    channel: "Call",
    occurredAt,
  });
  const company = await api.create("companies", { name: "Lumen" });
  const deal = await api.create("deals", {
    name: "Renewal",
    companyId: company.id,
    pipeline: "Sales",
    stage: "Discovery",
  });
  const { page, errors } = await visit(browser, `${url}/#token=${a.token}`);

  await find(page, "Call");
  await edit(page);
  const when = page.getByLabel("When");
  const before = await when.inputValue();
  await when.fill("2026-05-05T10:00");
  await lose(page, "interaction");
  await when.fill(before);
  await save(page, "interaction");
  assert.equal((await api.get("interactions", call.id)).occurredAt, occurredAt);

  await find(page, "Renewal");
  await edit(page);
  await page.getByLabel("Stage").selectOption("Lost");
  await page.getByLabel("Reason").fill("The wrong deal");
  await lose(page, "deal");
  await page.getByLabel("Stage").selectOption("Discovery");
  await save(page, "deal");
  const { stage, reason } = await api.get("deals", deal.id);
  assert.deepEqual([stage, reason], ["Discovery", ""]);
  assert.deepEqual(errors, []);
});

test("what was made private before it reached the server is never seen by others", async (t) => {
  const browser = await launch(t);
  const { a, b, api, url } = await local(t);
  const { page, errors } = await visit(browser, `${url}/#token=${a.token}`);
  await add(page, "interaction");
  await page.getByLabel("Title").fill("Salaries");
  await lose(page, "interaction", false);
  await page.getByLabel("Private to me").check();
  await save(page, "interaction");
  const { items } = await api.list("interactions");
  assert.deepEqual(
    items.map((item) => [item.name, item.private, item.version]),
    [["Salaries", true, 1]],
  );
  const { total } = await new CrmClient(url, b.token).list("interactions");
  assert.equal(total, 0);
  assert.deepEqual(errors, []);
});

test("a slow save closes its own form, and not one that was opened since", async (t) => {
  const browser = await launch(t);
  const { a, api, url } = await local(t);
  const { page, errors } = await visit(browser, `${url}/#token=${a.token}`);
  let answer = () => {};
  const asked = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/v1/companies", async (route) => {
    await asked;
    await route.fallback();
  });
  await add(page, "company");
  await page.getByLabel("Company name").fill("Lumen");
  await page.getByText("Save company").click();
  await page.getByLabel("Close", { exact: true }).click();
  await add(page, "interaction");
  await page.getByLabel("Title").fill("Typed meanwhile");
  answer();
  await page.getByRole("status").getByText("Saved").waitFor();
  assert.equal(await page.getByLabel("Title").inputValue(), "Typed meanwhile");
  await save(page, "interaction");
  assert.equal((await api.list("companies")).total, 1);
  assert.deepEqual(names((await api.list("interactions")).items), [
    "Typed meanwhile",
  ]);
  assert.deepEqual(errors, []);
});

test("a form that somebody fills in stays when their session ends, and is saved after they sign in", async (t) => {
  const browser = await launch(t);
  const { access, agent, url } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const { api } = agent(alex, team);
  const lumen = await api.create("companies", { name: "Lumen" });
  const { page, errors } = await visit(browser, url, alex.cookie);
  const signedIn = ({ cookie }: { cookie: string }) =>
    signIn(page.context(), url, cookie);
  const title = page.getByLabel("Title");
  const ended = page.getByText("Your session ended");

  await page.locator("aside").getByText("Companies").click();
  await page.locator("article").getByText("Lumen").waitFor();
  await add(page, "interaction");
  await title.fill("Call with Noor");
  const companies = page.locator("select[name=companyIds]");
  await companies.selectOption({ label: "Lumen" });
  await page.context().clearCookies();
  await comeBack(page);
  await ended.waitFor();
  assert.equal(await title.inputValue(), "Call with Noor");
  // What others wrote is not left on the screen.
  const nothingRead = async () => {
    assert.equal(await page.locator("article, aside").count(), 0);
    assert.doesNotMatch(
      (await page.locator("body").textContent()) ?? "",
      /Lumen/,
    );
  };
  await nothingRead();
  // It does not come back either when the network goes away.
  await page.route("**/v1/**", (route) => route.abort());
  const failed = page.waitForEvent("requestfailed");
  await comeBack(page);
  await failed;
  await page.waitForTimeout(200);
  await nothingRead();
  await page.unrouteAll();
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
    items.map(({ name, companyIds }) => [name, companyIds]),
    [["Call with Noor", [lumen.id]]],
  );

  // Without a form there is nothing to keep, and the page leads to the sign-in.
  await page.context().clearCookies();
  await comeBack(page);
  await page.waitForURL(/\/access\/signin/, { waitUntil: "commit" });
  assert.deepEqual(errors, []);
});

test("what somebody wrote is saved as theirs, whoever signs in meanwhile", async (t) => {
  const browser = await launch(t);
  const { access, agent, url } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const others = [
    access.person("Pat", team),
    access.person("Robin", access.organization("Rival")),
  ];
  const { api } = agent(alex, team);
  const { page, errors } = await visit(browser, url, alex.cookie);
  const title = page.getByLabel("Title");
  await page.locator("aside").getByText("Alex").waitFor();
  for (const other of others) {
    await add(page, "interaction");
    await title.fill("Private thoughts");
    await page.getByLabel("Private to me").check();
    // The page does not know yet that somebody else is there.
    await signIn(page.context(), url, other.cookie);
    await page.getByText("Save interaction").click();
    await page.getByText("Sign in as Alex in another tab").waitFor();
    await comeBack(page);
    await page.waitForLoadState("networkidle");
    assert.equal(await title.inputValue(), "Private thoughts");
    assert.equal(await page.locator("article, aside").count(), 0);
    await signIn(page.context(), url, alex.cookie);
    await comeBack(page);
    await page.locator("aside").waitFor();
    await save(page, "interaction");
  }
  assert.deepEqual(names((await api.list("interactions")).items), [
    "Private thoughts",
    "Private thoughts",
  ]);
  for (const other of others) {
    const { organizations: theirs } = await (
      await fetch(`${url}/v1/me`, { headers: { cookie: other.cookie } })
    ).json();
    const { total } = await agent(other, theirs[0].id).api.list("interactions");
    assert.equal(total, 0);
  }

  // Whoever is there now starts with their own desk as soon as the form is closed.
  await add(page, "interaction");
  await signIn(page.context(), url, first(others).cookie);
  await comeBack(page);
  await page.getByText("Your session ended").waitFor();
  await page.getByLabel("Close", { exact: true }).click();
  await page.locator("aside").getByText("Pat").waitFor();
  assert.deepEqual(errors, []);
});

test("an edit shows only what somebody typed once their session ended", async (t) => {
  const browser = await launch(t);
  const { access, agent, url } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const { api } = agent(alex, team);
  const { id } = await api.create("companies", {
    name: "Lumen",
    notes: "They want to sell",
  });
  const { page, errors } = await visit(browser, url, alex.cookie);
  await find(page, "Lumen");
  await edit(page);
  const [sector, notes] = [page.getByLabel("Sector"), page.getByLabel("Notes")];
  await sector.fill("Light");
  await page.context().clearCookies();
  await comeBack(page);
  await page.getByText("Your session ended").waitFor();
  assert.equal(await sector.isVisible(), true);
  assert.equal(await notes.isVisible(), false);
  assert.equal(await page.getByLabel("Company name").isVisible(), false);
  await signIn(page.context(), url, alex.cookie);
  await comeBack(page);
  await notes.waitFor();
  await save(page, "company");
  const saved = await api.get("companies", id);
  assert.deepEqual(
    [saved.name, saved.sector, saved.notes],
    ["Lumen", "Light", "They want to sell"],
  );
  assert.deepEqual(errors, []);
});
