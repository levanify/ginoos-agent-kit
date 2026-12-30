import assert from "node:assert/strict";
import test from "node:test";
import { board, on } from "./board.ts";
import { chrome } from "./chrome.ts";

test("a task is made, moved, filtered and seen by its assignee", async (t) => {
  const { ana, ben, as, w } = await board(t, await chrome(t));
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
  const { ana, as } = await board(t, await chrome(t));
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
  const { ana, as, w } = await board(t, await chrome(t));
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
  const { ana, as, w } = await board(t, await chrome(t));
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

test("the page follows what others do, but not while somebody types", async (t) => {
  const { ana, as, w } = await board(t, await chrome(t));
  const page = await as(ana, async (page) => page.clock.install());
  const title = (title: string) =>
    w.commit({
      project: "BETA",
      edits: [{ type: "update", task: "BETA-1", fields: { title } }],
    });
  title("By somebody else");
  await page.clock.runFor(16000);
  await page.getByText("By somebody else").waitFor();
  await page.locator('[data-value="BETA-1"]').click();
  title("Once more");
  await page.clock.runFor(16000);
  const typed = await on(page).field("Title").inputValue();
  assert.equal(typed, "By somebody else");
  await on(page).button("Close").click();
  await page.clock.runFor(16000);
  await page.getByText("Once more").waitFor();
});

test("each organization has its own board, and signing out ends it", async (t) => {
  const { people, other, ana, as } = await board(t, await chrome(t));
  people.join(ana.id, other);
  const page = await as(ana);
  await on(page).field("Organization").selectOption(other);
  await page.getByText("Start your first project").waitFor();
  assert.equal(await page.locator(".card").count(), 0);
  await on(page).field("Organization").selectOption({ label: "Studio" });
  await page.getByRole("heading", { name: "Product launch" }).waitFor();
  await on(page).button("Sign out").click();
  await page.waitForURL(/access\/signin/);
});

test("a search finds tasks while somebody types", async (t) => {
  const { ana, as } = await board(t, await chrome(t));
  const page = await as(ana);
  const search = page.getByPlaceholder("Search tasks");
  await search.pressSequentially("invite");
  await page.getByText("2 on board").waitFor();
  assert.equal(await search.inputValue(), "invite");
  await search.fill("");
  await page.getByText("11 on board").waitFor();
});
