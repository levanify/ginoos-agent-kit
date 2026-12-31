/** What happens to a form while others change the same project. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "@playwright/test";
import type { Edit } from "../../dist/index.js";
import { board, on } from "./board.ts";
import { chrome } from "./chrome.ts";

const project = "BETA";
const task = "BETA-1";
const COLUMNS = "Workflow and work limits";
type Board = Awaited<ReturnType<typeof board>>;
const byBen = ({ forBen }: Board, ...edits: Edit[]) =>
  forBen.commit({ project, edits });
const byAna = ({ w }: Board, ...edits: Edit[]) => w.commit({ project, edits });
const taskOf = async ({ w }: Board, id = task) => {
  const found = (await w.get(project)).tasks.find((t) => t.id === id);
  assert(found);
  return found;
};
const open = (page: Page, id = task) =>
  page.locator(`#content [data-value="${id}"]`).click();
async function save(page: Page, name = "Save changes") {
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name, exact: true }).click();
  await dialog.waitFor({ state: "detached" });
}
/** The question about one field that two people changed. */
const both = (page: Page, field: string) =>
  page.locator("dialog").getByRole("group", { name: field, exact: true });

test("a form saves only what was changed in it", async (t) => {
  const b = await board(t, await chrome(t));
  await byAna(b, {
    type: "update",
    task,
    fields: { labels: ["billing, EU", "x"] },
  });
  const page = await b.as(b.ana);
  await open(page);
  await on(page).field("Title").fill("Mine");
  await on(page).field("Comment").fill("Done");
  await byBen(b, { type: "comment", task, body: "Meanwhile" });
  await byBen(b, { type: "update", task, fields: { priority: "low" } });
  await byBen(b, { type: "move", task, column: "review" });
  await save(page);
  const { title, priority, column, labels, comments } = await taskOf(b);
  assert.deepEqual(
    [title, priority, column, labels],
    ["Mine", "low", "review", ["billing, EU", "x"]],
  );
  assert.deepEqual(
    comments.map(({ body }) => body),
    ["Meanwhile", "Done"],
  );
  const { edits } = (await b.w.history(project)).at(-1) ?? {};
  assert.deepEqual(
    edits?.map(({ action }) => action),
    [
      { type: "update", task, fields: { title: "Mine" } },
      { type: "comment", task, body: "Done" },
    ],
  );
  // A label with a comma also survives a change of the labels.
  await open(page);
  const field = on(page).field("Labels (comma separated)");
  await field.fill((await field.inputValue()) + ", new");
  await save(page);
  assert.deepEqual((await taskOf(b)).labels, ["billing, EU", "x", "new"]);
});

test("who changed the same as somebody else sees both and chooses", async (t) => {
  const b = await board(t, await chrome(t));
  const page = await b.as(b.ana);
  const { button, field, input } = on(page);
  await open(page);
  await field("Title").fill("Mine");
  await input("description").fill("My text");
  await input("priority").selectOption("low");
  await byBen(b, {
    type: "update",
    task,
    fields: { title: "Theirs", assignee: b.ben.id, priority: "low" },
  });
  await button("Save changes").click();
  await both(page, "Title").getByText("Theirs").waitFor();
  assert.equal(await page.locator("dialog legend").count(), 1);
  assert.equal(await field("Title").inputValue(), "Mine");
  assert.equal(await input("description").inputValue(), "My text");
  assert.equal(await input("assignee").inputValue(), b.ben.id);
  assert.equal((await taskOf(b)).title, "Theirs", "Nothing is saved yet");
  // Once more, before she has chosen.
  await byBen(b, {
    type: "update",
    task,
    fields: { description: "Their text" },
  });
  await both(page, "Title").getByLabel("Theirs").check();
  await button("Save changes").click();
  await both(page, "Description").getByText("Their text").waitFor();
  assert.equal(await field("Title").inputValue(), "Theirs");
  await save(page);
  const { title, description, assignee, priority } = await taskOf(b);
  assert.deepEqual(
    [title, description, assignee, priority],
    ["Theirs", "My text", b.ben.id, "low"],
  );
});

test("other forms and a new task are saved too while others work", async (t) => {
  const b = await board(t, await chrome(t));
  const page = await b.as(b.ana);
  const { button, field, input } = on(page);
  await button("New task").click();
  await field("Title").fill("New");
  await field("Comment").fill("First");
  await byBen(b, { type: "create", fields: { title: "By Ben" } });
  await save(page, "Create task");
  assert.equal((await taskOf(b, "BETA-13")).title, "By Ben");
  assert.equal((await taskOf(b, "BETA-14")).comments[0]?.body, "First");

  await button("Project settings").click();
  await field("Column name").nth(1).fill("Next up");
  const { columns } = await b.w.get(project);
  const limited = columns.map((c) =>
    c.id === "todo" ? { ...c, limit: 9 } : c,
  );
  await byAna(b, { type: "configure", description: "Why" });
  await byAna(b, { type: "configure", columns: limited });
  await button("Save changes").click();
  await both(page, COLUMNS).getByText("To do").waitFor();
  assert.equal(await field("Column name").nth(1).inputValue(), "Next up");
  assert.equal(await input("description").inputValue(), "Why");
  await save(page);
  const now = await b.w.get(project);
  assert.equal(now.description, "Why");
  assert.equal(now.columns[1]?.name, "Next up");
});

test("a click counts although others changed something else", async (t) => {
  const b = await board(t, await chrome(t));
  const page = await b.as(b.ana);
  await open(page);
  await byBen(b, { type: "comment", task, body: "Meanwhile" });
  await save(page, "Archive");
  assert((await taskOf(b)).archived);

  const other = "BETA-2";
  await open(page, other);
  await byBen(b, { type: "move", task: other, column: "review" });
  const archive = { name: "Archive", exact: true };
  await page.locator("dialog").getByRole("button", archive).click();
  await page.getByText(/BETA-2 was changed meanwhile/).waitFor();
  assert(!(await taskOf(b, other)).archived);
  await page.locator(`[data-column=review] [data-value="${other}"]`).waitFor();
});

test("a task of another project opens from My tasks and the inbox", async (t) => {
  const b = await board(t, await chrome(t));
  const page = await b.as(b.ana);
  const { button, field } = on(page);
  const fields = { title: "Sell", assignee: b.ana.id };
  await b.forBen.commit({
    project: "SHOP",
    edits: [
      { type: "createProject", name: "Shop" },
      { type: "create", column: "todo", fields },
    ],
  });
  for (const list of ["My tasks", "Inbox · 1"]) {
    await button("Refresh").click();
    await button(list).click();
    await page.locator('dialog [data-value="SHOP-1"]').click();
    await page.getByRole("heading", { name: "SHOP-1" }).waitFor();
    assert.equal(await field("Title").inputValue(), "Sell");
    await button("Close").click();
    await button("Product launch").click();
    await page.getByRole("heading", { name: "Product launch" }).waitFor();
  }
});

test("in a large organization everybody has their name", async (t) => {
  const b = await board(t, await chrome(t));
  for (let i = 0; i < 1001; i++) b.people.person("Teammate " + i, b.org);
  const zoe = b.people.person("Zoe Last", b.org);
  const lea = b.people.person("Lea Left", b.org);
  const edits = [zoe, lea].map(({ id: assignee }, i) => ({
    type: "update",
    task: "BETA-" + (i + 1),
    fields: { assignee },
  }));
  const response = await fetch(b.origin + "/api/commit", {
    method: "POST",
    headers: {
      cookie: b.ana.cookie,
      origin: b.origin,
      "content-type": "application/json",
    },
    body: JSON.stringify({ project, edits }),
  });
  assert.equal(response.status, 200);
  b.people.leave(lea.id, b.org);
  const page = await b.as(zoe);
  const avatar = (id: string) =>
    page.locator(`#content [data-value="${id}"] .avatar`).getAttribute("title");
  assert.equal(await avatar(task), "Zoe Last");
  assert.equal(await avatar("BETA-2"), "Former member");
  const me = page.locator("aside footer .avatar");
  assert.equal(await me.getAttribute("title"), "Zoe Last");
  await open(page);
  const chosen = page.locator("[name=assignee] option:checked");
  assert.equal((await chosen.innerText()).trim(), "Zoe Last");
});
