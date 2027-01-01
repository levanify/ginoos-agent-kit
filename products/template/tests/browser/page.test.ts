/** The page as a person uses it. */
import assert from "node:assert/strict";
import { openTab } from "@agent-kit/testing/browser";
import { type TestContext, test } from "vitest";
import { listen } from "./support.ts";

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

/** Alice has opened the first of two notes and typed into it. */
async function typing(t: TestContext) {
  const world = await signedIn(t);
  const { tab, openAs, alice, key, send } = world;
  const make = async (title: string): Promise<string> =>
    (await (await send(key, "POST", "/v1/notes", { title, body: `In ${title}` })).json()).id;
  const [plan, other] = [await make("Plan"), await make("Other")];
  await openAs(alice, `/?note=${plan}`);
  const text = tab.getByLabel("Text", { exact: true });
  const shows = (body: string) =>
    tab.waitForFunction((body) => document.querySelector("textarea")?.value === body, body);
  await shows("In Plan");
  await text.fill("Mine");
  const saved = async () => (await (await send(key, "GET", `/v1/notes/${plan}`)).json()).body;
  const choose = (title: string) => tab.getByRole("button", { name: title }).click();
  /** The next request to this address waits until what this gives is called. */
  async function hold(address: string) {
    let go = () => {};
    const released = new Promise<void>((resolve) => {
      go = resolve;
    });
    await tab.route(address, (route) => released.then(() => route.continue()), { times: 1 });
    return go;
  }
  return { ...world, plan, other, text, shows, savedText: saved, choose, hold };
}

test("what was typed stays while somebody looks at another note, and leaving asks first", async (t) => {
  const { tab, choose, shows, press, saved, savedText } = await typing(t);
  await choose("Other");
  await shows("In Other");
  await choose("Plan");
  await shows("Mine");
  assert.equal(await savedText(), "In Plan");
  const asks = tab.waitForEvent("dialog");
  const reload = tab.reload().catch(() => {});
  const dialog = await asks;
  assert.equal(dialog.type(), "beforeunload");
  await dialog.dismiss();
  await reload;
  await press("Save");
  await saved();
  assert.equal(await savedText(), "Mine");
  await tab.reload();
  await shows("Mine");
});

test("after somebody else changed it, both texts are there, and the person decides", async (t) => {
  const { tab, key, send, plan, press, saved, savedText, shows, text } = await typing(t);
  await send(key, "POST", `/v1/notes/${plan}/additions`, { text: "Theirs" });
  await press("Save");
  await tab.getByText(/was changed since/).waitFor();
  const theirs = tab.getByRole("region", { name: "Changed meanwhile" });
  await theirs.getByText("In Plan Theirs").waitFor();
  assert.equal(await text.inputValue(), "Mine");
  assert.equal(await savedText(), "In Plan\nTheirs");
  await press("Save");
  await saved();
  assert.equal(await savedText(), "Mine");
  assert.equal(await theirs.isVisible(), false);

  await text.fill("Mine again");
  await send(key, "POST", `/v1/notes/${plan}/additions`, { text: "Theirs again" });
  await press("Save");
  await press("Discard mine");
  await shows("Mine\nTheirs again");
  assert.equal(await savedText(), "Mine\nTheirs again");
});

test("when the session ends, what was typed can still be saved after signing in again", async (t) => {
  const { tab, press, saved, savedText, text } = await typing(t);
  const cookies = await tab.context().cookies();
  await tab.context().clearCookies();
  await press("Save");
  const link = tab.getByRole("status").getByRole("link", { name: "Sign in" });
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.equal(await text.inputValue(), "Mine");
  await tab.context().addCookies(cookies);
  await press("Save");
  await saved();
  assert.equal(await savedText(), "Mine");
});

test("what was typed during a slow save stays, and can be saved next", async (t) => {
  const { hold, plan, press, saved, savedText, text } = await typing(t);
  const go = await hold(`**/notes/${plan}/edits`);
  await press("Save");
  await text.fill("Mine and more");
  go();
  await saved();
  assert.equal(await text.inputValue(), "Mine and more");
  assert.equal(await savedText(), "Mine");
  await press("Save");
  await saved();
  assert.equal(await savedText(), "Mine and more");
});

test("a server that never answers is given up, and the text can be saved again", async (t) => {
  const { tab, plan, press, saved, savedText, text } = await typing(t);
  // A thousand times as fast, once.
  await tab.evaluate(() => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => {
      AbortSignal.timeout = real;
      return real(ms / 1000);
    };
  });
  await tab.route(`**/notes/${plan}/edits`, () => {}, { times: 1 });
  await press("Save");
  await tab
    .getByRole("status")
    .getByText(/did not answer/)
    .waitFor();
  assert.equal(await text.inputValue(), "Mine");
  await press("Save");
  await saved();
  assert.equal(await savedText(), "Mine");
});

test("the note that was chosen last is shown, whichever answer comes last", async (t) => {
  const { tab, hold, plan, choose, shows, text } = await typing(t);
  await choose("Other");
  await shows("In Other");
  const go = await hold(`**/notes/${plan}/view`);
  await choose("Plan");
  await choose("Other");
  await tab.waitForLoadState();
  const late = tab.waitForResponse(`**/notes/${plan}/view`);
  go();
  await (await late).finished();
  // The page handles what comes next after it.
  await tab.evaluate(async () => (await fetch("/healthz")).text());
  assert.equal(await text.inputValue(), "In Other");
});

test("older notes are found by title, and reached one part after the other", async (t) => {
  const { tab, choose, send, key, shows } = await typing(t);
  for (let at = 0; at < 35; at++) await send(key, "POST", "/v1/notes", { title: `More ${at}` });
  const listed = tab.getByRole("navigation").getByRole("listitem");
  await tab.getByLabel("Search").fill("OTHER");
  await tab.waitForFunction(() => document.querySelectorAll("#notes li").length === 1);
  await choose("Other");
  await shows("In Other");
  await tab.getByLabel("Search").fill("");
  await tab.getByRole("button", { name: "Older" }).click();
  await tab.getByRole("button", { name: "Plan" }).waitFor();
  assert.equal(await listed.count(), 7);
  await tab.getByRole("button", { name: "Newest" }).click();
  await tab.getByRole("button", { name: "More 34" }).waitFor();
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
  tab.on("dialog", () => assert.fail("Nothing was typed into it, so leaving asks nothing"));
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
