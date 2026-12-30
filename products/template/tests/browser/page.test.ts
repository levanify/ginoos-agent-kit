/** The page as a person uses it. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { listen, openTab } from "./support.ts";

async function signedIn(t: TestContext) {
  const world = await listen(t);
  const tab = await openTab(t);
  /** Opens the page as somebody. */
  async function openAs({ cookie }: { cookie: string }, address = "/") {
    const [name = "", value = ""] = cookie.split("=");
    await tab.context().addCookies([{ name, value, url: world.origin }]);
    await tab.goto(world.origin + address);
  }
  const press = (name: string) => tab.getByRole("button", { name, exact: true }).click();
  const saved = () => tab.getByRole("status").getByText("Saved").waitFor();
  return { ...world, tab, openAs, press, saved };
}

test("a person writes, goes back and finds it again", async (t) => {
  const { tab, openAs, press, saved, alice } = await signedIn(t);
  await openAs(alice);
  await press("New note");
  await tab.getByLabel("Title").fill("Plan");
  await tab.getByLabel("Text").fill("First");
  await press("Save");
  await saved();
  await tab.getByLabel("Text").fill("Second");
  await press("Save");
  await tab.getByText(/^3 · Alice/).waitFor();
  await tab.getByRole("listitem").filter({ hasText: /^2 · / }).getByRole("button").click();
  await tab.getByText(/^4 · Alice/).waitFor();
  assert.equal(await tab.getByLabel("Text").inputValue(), "First");
  await tab.reload();
  await tab.getByRole("button", { name: "Plan" }).waitFor();
  assert.equal(await tab.getByLabel("Text").inputValue(), "First");
});

test("what an agent changed meanwhile is not overwritten, and what was typed stays", async (t) => {
  const { tab, openAs, press, alice, key, send } = await signedIn(t);
  const { id, url } = await (await send(key, "POST", "/v1/notes", { title: "Plan" })).json();
  await openAs(alice, url.slice(new URL(url).origin.length));
  await tab.getByLabel("Text").fill("Mine");
  await send(key, "POST", `/v1/notes/${id}/additions`, { text: "Theirs" });
  await press("Save");
  await tab.getByText(/was changed since/).waitFor();
  assert.equal(await tab.getByLabel("Text").inputValue(), "Mine");
  assert.equal((await (await send(key, "GET", `/v1/notes/${id}`)).json()).body, "Theirs");
});

test("the owner shares it, and somebody who may only read cannot change it", async (t) => {
  const { tab, openAs, press, alice, bob, key, send } = await signedIn(t);
  const { url } = await (await send(key, "POST", "/v1/notes", { title: "<b>Plan</b>" })).json();
  const address = url.slice(new URL(url).origin.length);
  await openAs(alice, address);
  await press("Share");
  await tab.getByRole("dialog").getByRole("combobox").first().fill("Bob");
  await tab.getByRole("option", { name: /Bob/ }).click();
  await tab.getByRole("dialog").getByRole("listitem").filter({ hasText: "Bob" }).waitFor();
  await openAs(bob, address);
  await tab.getByRole("button", { name: "<b>Plan</b>" }).waitFor();
  assert.equal(await tab.getByLabel("Text").isEditable(), false);
  assert.equal(await tab.getByRole("button", { name: "Save" }).isVisible(), false);
});

test("a person switches between organizations", async (t) => {
  const { tab, openAs, alice, key, send, other } = await signedIn(t);
  await send(key, "POST", "/v1/notes", { title: "Of Studio" });
  await openAs(alice);
  await tab.getByRole("button", { name: "Of Studio" }).waitFor();
  await tab.getByLabel("Organization").selectOption("Other");
  await tab.waitForURL(`**/?organization=${other}`);
  await tab.getByLabel("Organization").waitFor();
  assert.equal(await tab.getByRole("button", { name: "Of Studio" }).count(), 0);
});
