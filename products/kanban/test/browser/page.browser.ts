/** Every button of the page. A new one does not compile until it is tried here. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "@playwright/test";
import { type Edit, report } from "../../dist/index.js";
import type { Action } from "../../web/actions.ts";
import { board, on } from "./board.ts";
import { chrome } from "./chrome.ts";

type Board = Awaited<ReturnType<typeof board>>;
const project = "BETA";
/** Before Ana opens the page. */
type Before = (b: Board) => Promise<unknown>;
type Try = (page: Page, b: Board) => Promise<void>;
const edit =
  (...edits: Edit[]): Before =>
  ({ w }) =>
    w.commit({ project, edits });

/** The part of the page that is on top. */
const dialog = (page: Page) => page.locator("dialog[open]");
const inDialog = (page: Page, name: string) =>
  dialog(page).getByRole("button", { name, exact: true });
const saved = (page: Page) => dialog(page).waitFor({ state: "detached" });
const open = (page: Page, task: string) =>
  page.locator(`.card[data-value="${task}"]`).click();
const taskOf = async ({ w }: Board, id: string) => {
  const task = (await w.get(project)).tasks.find((t) => t.id === id);
  assert(task);
  return task;
};
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true }).waitFor();
const cards = (page: Page) => page.locator("#content .card");

const buttons: Record<Action, [Try, Before?]> = {
  activity: [
    async (page) => {
      await on(page).button("Activity").click();
      await heading(page, "Product launch · Activity");
      const [latest, first] = await dialog(page)
        .locator("article")
        .allInnerTexts();
      assert.match(latest ?? "", /Ben Lee[\s\S]*comment BETA-1/);
      assert.match(
        first ?? "",
        /Ana Park[\s\S]*createProject[\s\S]*create BETA-12/,
      );
    },
    ({ forBen }) =>
      forBen.commit({
        project,
        edits: [{ type: "comment", task: "BETA-1", body: "Hello" }],
      }),
  ],
  add: [
    async (page, b) => {
      const lane = page.locator('[data-column="doing"]');
      await lane.getByRole("button", { name: "Add task" }).first().click();
      const { field, input } = on(page);
      assert.equal(await input("column").inputValue(), "doing");
      await field("Title").fill("Thirteenth");
      await field("Labels (comma separated)").fill("One, Two");
      await inDialog(page, "Create task").click();
      await saved(page);
      const { title, column, labels, created } = await taskOf(b, "BETA-13");
      assert.deepEqual(
        [title, column, labels],
        ["Thirteenth", "doing", ["One", "Two"]],
      );
      assert(created);
    },
  ],
  addCol: [
    async (page, { w }) => {
      await on(page).button("Project settings").click();
      await inDialog(page, "New column").click();
      await inDialog(page, "Save changes").click();
      await saved(page);
      const { columns } = await w.get(project);
      assert.equal(columns.length, 6);
      assert.equal(columns.at(-1)?.name, "New column");
      await page.locator(".lane").nth(4).waitFor();
    },
  ],
  agents: [
    async (page, { origin }) => {
      await on(page).button("Connect agent").click();
      const address = await dialog(page).locator("code").innerText();
      assert.equal(address, origin + "/mcp");
      const link = dialog(page).getByRole("link", {
        name: "Manage connections",
      });
      assert.match((await link.getAttribute("href")) ?? "", /^https:/);
    },
  ],
  archive: [
    async (page) => {
      await on(page).button("Archive").click();
      assert.equal(await dialog(page).locator(".card").count(), 1);
      await dialog(page).getByText("Old project").waitFor();
      await open(page, "BETA-2");
      await inDialog(page, "Restore task").click();
      await saved(page);
      await page.locator('#content [data-value="BETA-2"]').waitFor();
    },
    async (b) => {
      await edit({ type: "archive", task: "BETA-2", archived: true })(b);
      await b.w.commit({
        project: "OLD",
        edits: [
          { type: "createProject", name: "Old project" },
          { type: "configure", archived: true },
        ],
      });
    },
  ],
  close: [
    async (page, b) => {
      await open(page, "BETA-1");
      await on(page).field("Title").fill("Not saved");
      await inDialog(page, "Close").click();
      await saved(page);
      assert.notEqual((await taskOf(b, "BETA-1")).title, "Not saved");
    },
  ],
  cycle: [
    async (page, { w }) => {
      const { button, field } = on(page);
      await button("Cycles").click();
      await button("New cycle").click();
      await field("Name").fill("Next");
      await field("Starts").fill("2030-01-01");
      await field("Ends").fill("2030-01-10");
      await inDialog(page, "Save changes").click();
      await saved(page);
      await button("Edit cycle").first().click();
      await field("Name").fill("Before");
      await inDialog(page, "Save changes").click();
      await saved(page);
      const { cycles } = await w.get(project);
      assert.deepEqual(
        cycles.map(({ name }) => name),
        ["Before", "Next"],
      );
      assert.equal(cycles[1]?.end, "2030-01-10");
    },
  ],
  filters: [
    async (page, b) => {
      const { button, field, input } = on(page);
      await button("Filter").click();
      await input("assignee").selectOption({ label: "Unassigned" });
      await input("kind").selectOption("bug");
      await field("Blocked").check();
      await inDialog(page, "Apply filters").click();
      await page.getByText("1 on board").waitFor();
      assert.equal(await cards(page).getAttribute("data-value"), "BETA-3");
      // The form still has what was chosen.
      await button("Filter").click();
      assert.equal(await input("kind").inputValue(), "bug");
      assert(await field("Blocked").isChecked());
      assert.equal((await taskOf(b, "BETA-3")).assignee, null);
    },
    edit(
      {
        type: "update",
        task: "BETA-3",
        fields: { kind: "bug", assignee: null, blockedBy: ["BETA-1"] },
      },
      { type: "update", task: "BETA-4", fields: { kind: "bug" } },
    ),
  ],
  hideProject: [
    async (page, { w }) => {
      await on(page).button("Project settings").click();
      await inDialog(page, "Archive").click();
      await heading(page, "Product launch · Archived");
      assert((await w.get(project)).archived);
    },
  ],
  hideTask: [
    async (page, b) => {
      await open(page, "BETA-1");
      await inDialog(page, "Archive").click();
      await page.getByText("10 on board").waitFor();
      assert((await taskOf(b, "BETA-1")).archived);
    },
  ],
  inbox: [
    async (page) => {
      await on(page).button("Inbox · 101").click();
      await dialog(page).getByText("Ben Lee · comment").first().waitFor();
      assert.equal(await dialog(page).locator(".card").count(), 100);
      await inDialog(page, "Older").click();
      await inDialog(page, "Older").waitFor({ state: "detached" });
      await dialog(page).locator(".card").click();
      assert.equal(await on(page).field("Comment").inputValue(), "");
      assert.equal(await dialog(page).locator("article").count(), 101);
    },
    async ({ forBen }) => {
      for (const count of [100, 1])
        await forBen.commit({
          project,
          edits: Array.from({ length: count }, () => ({
            type: "comment",
            task: "BETA-1",
            body: "Look",
          })),
        });
    },
  ],
  menu: [
    async (page) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const menu = page.locator("aside");
      const isOut = async () => ((await menu.boundingBox())?.x ?? -1) < 0;
      assert(await isOut());
      await on(page).button("Toggle navigation").click();
      await page.waitForFunction(
        () =>
          (document.querySelector("aside")?.getBoundingClientRect().x ?? -1) >=
          0,
      );
      await on(page).button("My tasks").waitFor();
    },
  ],
  mine: [
    async (page, { w, ana }) => {
      await on(page).button("My tasks").click();
      const mine = await w.search({ assignee: ana.id, closed: false });
      await heading(page, "My open tasks");
      const shown = await dialog(page).locator(".card strong").allInnerTexts();
      assert(mine.length > 1);
      assert.deepEqual(
        shown,
        mine.map(({ title }) => title),
      );
    },
  ],
  new: [
    async (page, { w }) => {
      const { button, field, input } = on(page);
      await button("New project").click();
      await field("Project name").fill("Second");
      await page.locator("[name=key]").fill("second");
      await input("description").fill("Why");
      await inDialog(page, "Create project").click();
      await heading(page, "Second");
      assert.equal((await w.get("SECOND")).description, "Why");
    },
  ],
  project: [
    async (page) => {
      await on(page).button("Shop").click();
      await heading(page, "Shop");
      await on(page).button("Product launch").click();
      await heading(page, "Product launch");
    },
    ({ w }) =>
      w.commit({
        project: "SHOP",
        edits: [{ type: "createProject", name: "Shop" }],
      }),
  ],
  refresh: [
    async (page, b) => {
      await edit({ type: "archive", task: "BETA-1", archived: true })(b);
      await page.getByText("11 on board").waitFor();
      await on(page).button("Refresh").click();
      await page.getByText("10 on board").waitFor();
    },
  ],
  remove: [
    async (page, b) => {
      await open(page, "BETA-1");
      const [, ...others] = (await taskOf(b, "BETA-1")).checklist;
      await inDialog(page, "Remove").first().click();
      await inDialog(page, "Save changes").click();
      await saved(page);
      assert.deepEqual((await taskOf(b, "BETA-1")).checklist, others);
      await on(page).button("Project settings").click();
      await inDialog(page, "Remove column").last().click();
      await inDialog(page, "Save changes").click();
      await saved(page);
      assert.equal((await b.w.get(project)).columns.length, 5);
    },
    async (b) => {
      const { columns } = await b.w.get(project);
      const empty = {
        id: "x",
        name: "Empty",
        stage: "todo" as const,
        limit: null,
      };
      await edit({ type: "configure", columns: [...columns, empty] })(b);
    },
  ],
  reset: [
    async (page) => {
      await page.getByPlaceholder("Search tasks").fill("invite");
      await page.getByText("2 on board").waitFor();
      await on(page).button("Clear").click();
      await page.getByText("11 on board").waitFor();
      assert.equal(await on(page).button("Clear").count(), 0);
    },
  ],
  restoreProject: [
    async (page, { w }) => {
      await on(page).button("Archive").click();
      await inDialog(page, "Product launch").click();
      await on(page).button("Restore project").click();
      await heading(page, "Product launch");
      assert(!(await w.get(project)).archived);
    },
    async (b) => {
      await edit({ type: "configure", archived: true })(b);
      await b.w.commit({
        project: "SHOP",
        edits: [
          { type: "createProject", name: "Shop" },
          { type: "create", column: "todo", fields: { title: "Sell" } },
        ],
      });
    },
  ],
  saveView: [
    async (page, { w }) => {
      const { button, field } = on(page);
      await page.getByPlaceholder("Search tasks").fill("invite");
      await button("Save view").click();
      await field("View name").fill("Invites");
      await inDialog(page, "Save changes").click();
      await button("Invites").waitFor();
      assert.deepEqual((await w.get(project)).views, [
        { name: "Invites", filter: { text: "invite" } },
      ]);
    },
  ],
  seen: [
    async (page, { w }) => {
      await on(page).button("Inbox · 1").click();
      await inDialog(page, "Mark all read").click();
      await on(page).button("Inbox").first().waitFor();
      assert.equal(await w.unread(), 0);
    },
    ({ forBen }) =>
      forBen.commit({
        project,
        edits: [{ type: "comment", task: "BETA-1", body: "Hello" }],
      }),
  ],
  settings: [
    async (page, { w }) => {
      const { button, field, input } = on(page);
      await button("Project settings").click();
      await field("Name").fill("Launch");
      await input("description").fill("Soon");
      await field("Column name").nth(1).fill("Next up");
      await field("Stage").nth(3).selectOption("todo");
      await field("WIP limit").nth(2).fill("3");
      await inDialog(page, "Save changes").click();
      await heading(page, "Launch");
      await page.getByText("Work limit reached").waitFor();
      const { name, description, columns } = await w.get(project);
      assert.deepEqual([name, description], ["Launch", "Soon"]);
      assert.equal(columns[1]?.name, "Next up");
      assert.equal(columns[3]?.stage, "todo");
      assert.equal(columns[2]?.limit, 3);
    },
  ],
  step: [
    async (page, b) => {
      await open(page, "BETA-2");
      await inDialog(page, "Add checklist item").click();
      // The new field has the focus.
      await page.keyboard.type("Ask Ben");
      await dialog(page).getByLabel("Completed").check();
      await inDialog(page, "Save changes").click();
      await saved(page);
      assert.deepEqual((await taskOf(b, "BETA-2")).checklist, [
        { title: "Ask Ben", done: true },
      ]);
    },
  ],
  tab: [
    async (page, { w }) => {
      const p = await w.get(project);
      const tab = (name: string) =>
        page.locator("nav").getByRole("button", { name }).click();
      const shown = () => page.locator("#content strong").allInnerTexts();
      const titles = (tasks: typeof p.tasks) => tasks.map((t) => t.title);
      await tab("List");
      assert.equal((await shown()).length, 12);
      await tab("Backlog");
      assert.deepEqual(
        await shown(),
        titles(p.tasks.filter((t) => t.column === "backlog")),
      );
      await tab("Schedule");
      const open = p.tasks.filter((t) => !t.completed);
      const byDay = open.sort((a, b) =>
        (a.due ?? "").localeCompare(b.due ?? ""),
      );
      assert.deepEqual(await shown(), titles(byDay));
      await tab("Cycles");
      await page.getByText("3 / 11 complete").waitFor();
      await tab("Insights");
      const { total, done, points, completedPoints } = report(p);
      const [all, finished, , , scored] = await page
        .locator(".summary h1")
        .allInnerTexts();
      assert.deepEqual(
        [all, finished, scored],
        [String(total), String(done), `${completedPoints} / ${points}`],
      );
      await tab("Board");
      assert.equal(await cards(page).count(), 11);
    },
  ],
  task: [
    async (page, b) => {
      await open(page, "BETA-1");
      const { field, input } = on(page);
      const { title, due, checklist } = await taskOf(b, "BETA-1");
      assert.equal(await field("Title").inputValue(), title);
      assert.equal(await field("Deadline").inputValue(), due);
      await field("Estimate (points)").fill("2.5");
      await input("parent").selectOption("BETA-2");
      await field("Blocked by (comma-separated task IDs)").fill(
        "BETA-3, BETA-5",
      );
      await field("Attachments (one HTTP or HTTPS link per line)").fill(
        "https://example.com/a",
      );
      await input("column").selectOption("review");
      await inDialog(page, "Save changes").click();
      await saved(page);
      const now = await taskOf(b, "BETA-1");
      assert.deepEqual(
        [now.estimate, now.parent, now.blockedBy, now.links, now.column],
        [
          2.5,
          "BETA-2",
          ["BETA-3", "BETA-5"],
          ["https://example.com/a"],
          "review",
        ],
      );
      assert.deepEqual(
        [now.title, now.due, now.checklist],
        [title, due, checklist],
      );
    },
  ],
  up: [
    async (page, { w }) => {
      const before = (await w.get(project)).columns.map(({ id }) => id);
      await on(page).button("Project settings").click();
      await inDialog(page, "Move left").nth(3).click();
      await inDialog(page, "Save changes").click();
      await saved(page);
      const after = (await w.get(project)).columns.map(({ id }) => id);
      const [a, b, c, d, e] = before;
      assert.deepEqual(after, [a, b, d, c, e]);
    },
  ],
  view: [
    async (page) => {
      await on(page).button("Urgent").click();
      await page.getByText("1 tasks").waitFor();
      assert.equal(await cards(page).getAttribute("data-value"), "BETA-4");
    },
    edit({
      type: "saveView",
      view: { name: "Urgent", filter: { priority: "urgent" } },
    }),
  ],
};

test(
  "every button of the page does its work",
  { concurrency: 4 },
  async (t) => {
    const browser = await chrome(t);
    await Promise.all(
      Object.entries(buttons).map(([name, [attempt, before]]) =>
        t.test(name, async (t) => {
          const b = await board(t, browser);
          await before?.(b);
          await attempt(await b.as(b.ana), b);
        }),
      ),
    );
  },
);
