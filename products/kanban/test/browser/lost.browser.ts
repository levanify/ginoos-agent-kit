/** What happens to a form when an answer is slow, lost, or comes after the session has ended. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Page, Route } from "@playwright/test";
import { board, on } from "./board.ts";
import { chrome } from "./chrome.ts";

const project = "BETA";
const COMMIT = "**/api/commit";
type Board = Awaited<ReturnType<typeof board>>;
const taskOf = async ({ w }: Board, id: string) => {
  const found = (await w.get(project)).tasks.find((t) => t.id === id);
  assert(found);
  return found;
};
const open = (page: Page, id: string) =>
  page.locator(`#content [data-value="${id}"]`).click();
const isSaved = (page: Page) =>
  page.locator("dialog[open]").waitFor({ state: "detached" });
const toast = (page: Page, text: RegExp) =>
  page.locator("#toast").filter({ hasText: text }).waitFor();
/** The next request does not end before `go` is called. */
async function hold(page: Page, address: string) {
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  await page.route(
    address,
    async (route) => {
      await held;
      await route.continue();
    },
    { times: 1 },
  );
  return () => go();
}
/** The next commit gets no answer. */
const lose = (page: Page, isDone: boolean) =>
  page.route(
    COMMIT,
    async (route: Route) => {
      if (isDone) await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );

test("a late answer leaves the form alone that was opened meanwhile", async (t) => {
  const b = await board(t, await chrome(t));
  const page = await b.as(b.ana);
  const { button, field, input } = on(page);
  const saveAndGoOn = async (title: string, text: string) => {
    await open(page, "BETA-1");
    await field("Title").fill(title);
    const go = await hold(page, COMMIT);
    await button("Save changes").click();
    await button("Close").click();
    await open(page, "BETA-2");
    await input("description").fill(text);
    return go;
  };
  const isThere = async (text: string) => {
    await page.getByRole("heading", { name: "BETA-2" }).waitFor();
    assert.equal(
      await field("Title").inputValue(),
      (await taskOf(b, "BETA-2")).title,
    );
    assert.equal(await input("description").inputValue(), text);
  };
  // It is saved.
  let go = await saveAndGoOn("One", "First");
  go();
  await page.locator("#content").getByText("One", { exact: true }).waitFor();
  await isThere("First");
  await button("Close").click();
  // Somebody else changed the same.
  go = await saveAndGoOn("Mine", "Second");
  await b.forBen.commit({
    project,
    edits: [{ type: "update", task: "BETA-1", fields: { title: "Bens" } }],
  });
  go();
  await toast(page, /BETA-1.*not saved/);
  await isThere("Second");
  await button("Save changes").click();
  await isSaved(page);
  assert.equal((await taskOf(b, "BETA-1")).title, "Bens");
  assert.equal((await taskOf(b, "BETA-2")).description, "Second");
  // A list that comes late does not take the place of a form.
  go = await hold(page, "**/api/search");
  await button("My tasks").click();
  await open(page, "BETA-2");
  await input("description").fill("Third");
  const listed = page.waitForResponse("**/api/search");
  go();
  await (await listed).finished();
  await isThere("Third");
});

test("what is saved again after a lost answer is done once", async (t) => {
  const b = await board(t, await chrome(t));
  const page = await b.as(b.ana);
  const { button, field } = on(page);
  const before = (await b.w.get(project)).tasks.length;
  /** Ben works on the same project before she tries again. */
  const again = async (name: string) => {
    await toast(page, /No answer/);
    await b.forBen.commit({
      project,
      edits: [{ type: "comment", task: "BETA-3", body: "Meanwhile" }],
    });
    await button(name).click();
    await isSaved(page);
  };
  for (const isDone of [true, false]) {
    const title = isDone ? "Answer lost" : "Question lost";
    await button("New task").click();
    await field("Title").fill(title);
    await field("Comment").fill("First");
    await lose(page, isDone);
    await button("Create task").click();
    await again("Create task");
    const made = await b.w.search({ text: title }, project);
    assert.deepEqual(
      made.map(({ comments }) => comments.map(({ body }) => body)),
      [["First"]],
    );
    await open(page, "BETA-1");
    await field("Title").fill(title);
    await field("Comment").fill(title);
    await lose(page, isDone);
    await button("Save changes").click();
    await again("Save changes");
    assert.equal((await taskOf(b, "BETA-1")).title, title);
  }
  assert.equal((await b.w.get(project)).tasks.length, before + 2);
  assert.deepEqual(
    (await taskOf(b, "BETA-1")).comments.map(({ body }) => body),
    ["Answer lost", "Question lost"],
  );
  await button("New project").click();
  await field("Project name").fill("Second");
  await page.locator("[name=key]").fill("SECOND");
  await lose(page, true);
  await button("Create project").click();
  await toast(page, /No answer/);
  await button("Create project").click();
  await page.getByRole("heading", { name: "Second", exact: true }).waitFor();
});

test("who clicks twice saves once, and what was typed stays until then", async (t) => {
  const b = await board(t, await chrome(t));
  const page = await b.as(b.ana);
  const { button, field } = on(page);
  const before = (await b.w.get(project)).tasks.length;
  await button("New task").click();
  await field("Title").fill("Only once");
  const go = await hold(page, COMMIT);
  await page.locator("dialog form").evaluate((form: HTMLFormElement) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  assert(await button("Create task").isDisabled());
  assert.equal(await field("Title").inputValue(), "Only once");
  go();
  await isSaved(page);
  assert.equal((await b.w.get(project)).tasks.length, before + 1);
  // The same with a button that needs no form.
  const { revision } = await b.w.get(project);
  await open(page, "BETA-2");
  await page
    .locator("dialog [data-action=hideTask]")
    .evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
  await isSaved(page);
  assert.equal((await b.w.get(project)).revision, revision + 1);
});

test("a form stays when the session ends, for the person who opened it", async (t) => {
  const b = await board(t, await chrome(t));
  const page = await b.as(b.ana);
  const { button, field } = on(page);
  const before = await b.w.get(project);
  const signIn = async ({ cookie }: { cookie: string }) => {
    const [name = "", value = ""] = cookie.split("=");
    await page.context().addCookies([{ name, value, url: b.origin }]);
  };
  const create = () => button("Create task").click();
  const isKept = async (text: RegExp) => {
    await toast(page, text);
    assert.equal(await field("Title").inputValue(), "An hour of work");
    assert.equal(await page.locator("#root > *").count(), 0, "It is hidden");
    assert.deepEqual(await b.w.get(project), before);
  };
  await button("New task").click();
  await field("Title").fill("An hour of work");
  await page.context().clearCookies();
  await create();
  await isKept(/session has ended\.\s+Sign in again as Ana Park/);
  // Signed in, but without a network.
  await signIn(b.ana);
  await lose(page, false);
  await create();
  await isKept(/No answer/);
  // Somebody else signed in in another tab.
  await signIn(b.ben);
  await create();
  await isKept(/session has ended\.\s+Sign in again as Ana Park/);
  await signIn(b.ana);
  await create();
  await page.locator(".card").filter({ hasText: "An hour of work" }).waitFor();
  assert.equal((await b.w.search({ text: "An hour of work" })).length, 1);
  assert.equal((await b.w.get(project)).tasks.at(-1)?.reporter, b.ana.id);
  // Without a form there is nothing to keep.
  await page.context().clearCookies();
  await button("Refresh").click();
  await page.locator("#root > *").first().waitFor({ state: "detached" });
});
