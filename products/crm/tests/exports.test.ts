/** What other apps import, from the client and for React. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  createElement,
  type FunctionComponent,
  type ReactElement,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import {
  CrmClient,
  CrmError,
  changes,
  channels,
  closed,
  day,
  filters,
  isKind,
  kinds,
  linksOf,
  lost,
  openTasks,
  type Row,
  schemas,
  templates,
} from "../src/client.ts";
import type * as Views from "../src/views.tsx";
import { local } from "./crew.ts";

test("the client sends a new key with each write, unless it is given one", async (t) => {
  const { api } = await local(t);
  const data = { name: "Lumen" };
  const [one, two] = [
    await api.create("companies", data),
    await api.create("companies", data),
  ];
  assert.notEqual(one.id, two.id);
  const kept = await api.update(
    "companies",
    one.id,
    1,
    { sector: "Energy" },
    "k",
  );
  assert.deepEqual(
    await api.update("companies", one.id, 1, { sector: "Energy" }, "k"),
    kept,
  );
  assert.equal((await api.context("companies", one.id)).record.version, 2);
  assert.deepEqual(
    (await api.history("companies", one.id)).map(({ version }) => version),
    [2, 1],
  );
});

test("a refusal reaches an app with its message, code and status, also a code from a newer server", async (t) => {
  const { url } = await local(t);
  const wrong = new CrmClient(url, "wrong");
  await assert.rejects(wrong.workspace(), (error) => {
    assert.ok(error instanceof CrmError);
    assert.deepEqual(
      [error.code, error.status, error.message],
      ["unauthorized", 401, "A valid CRM token is required"],
    );
    return true;
  });
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: "Come back", code: "sleeping" }, { status: 418 }),
  );
  await assert.rejects(wrong.workspace(), { code: "internal", status: 418 });
});

test("a day is the date in a time zone, some days from now", (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-03-08T02:30:00Z"),
  });
  assert.equal(day(0, "UTC"), "2026-03-08");
  assert.equal(day(0, "America/New_York"), "2026-03-07");
  assert.equal(day(1, "Asia/Tokyo"), "2026-03-09");
  assert.equal(day(-8, "UTC"), "2026-02-28");
});

const task = (
  name: string,
  rest: Partial<Row<"tasks">> = {},
): Row<"tasks"> => ({
  ...{ id: name, version: 1, createdBy: "a", createdAt: "", updatedAt: "" },
  ...{ name, due: "2026-05-02", ...rest },
});
test("open tasks are those to do now, by date and then priority", () => {
  const found = openTasks([
    task("later", { due: "2026-05-03" }),
    task("normal"),
    task("high", { priority: "High" }),
    task("done", { status: "Done" }),
    task("asleep", { snoozeUntil: day(1, "UTC"), timeZone: "UTC" }),
    task("awake", {
      due: "2026-05-01",
      snoozeUntil: day(0, "UTC"),
      timeZone: "UTC",
    }),
  ]);
  assert.deepEqual(
    found.map(({ name }) => name),
    ["awake", "high", "normal", "later"],
  );
});

test("links are the ids of everything a record points to", () => {
  const links = {
    companyId: "a",
    interactionId: "b",
    personIds: ["c"],
    companyIds: ["d"],
    dealIds: ["e"],
    roles: [{ personId: "f" }],
  };
  assert.deepEqual(linksOf(links), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual(linksOf({ companyId: null }), []);
});

test("the lists that forms are made of are what the server accepts", async (t) => {
  const { api } = await local(t);
  const { id: companyId } = await api.create("companies", { name: "Lumen" });
  assert.ok(kinds.every(isKind));
  assert.equal(isKind("notes"), false);
  assert.deepEqual(Object.keys(schemas), [...kinds]);
  assert.deepEqual(Object.keys(changes), [...kinds]);
  for (const kind of kinds) {
    // Every field of an edit is optional, and nothing new gets in.
    assert.deepEqual(changes[kind].parse({}), {});
    assert.ok(!changes[kind].safeParse({ surprise: 1 }).success);
    assert.ok(!schemas[kind].safeParse({}).success);
  }
  const followUp = { name: "Next", due: "2026-05-01" };
  assert.ok(!changes.interactions.safeParse({ followUp }).success);
  const all = { limit: 100, offset: 0, q: "" };
  assert.deepEqual(filters.parse({}), all);
  assert.deepEqual(filters.parse({ limit: "5" }), { ...all, limit: 5 });
  for (const channel of channels)
    await api.create("interactions", {
      ...{ name: channel, channel, occurredAt: "2026-05-01T09:00:00Z" },
    });
  for (const pipeline of ["Sales", "Investment", "Fundraising"] as const) {
    for (const stage of templates[pipeline]) {
      const deal = { name: stage, companyId, pipeline, stage };
      if (lost.includes(stage))
        await assert.rejects(api.create("deals", deal), { code: "invalid" });
      await api.create("deals", { ...deal, reason: "Price" });
    }
  }
});

test("channels and stages keep their names and order, because records hold them", () => {
  assert.deepEqual(channels, [
    "Meeting",
    "Call",
    "Email",
    "Introduction",
    "Note",
  ]);
  const { Sales, Investment, Fundraising, ...others } = templates;
  assert.deepEqual(others, {});
  assert.equal(
    Sales.join(),
    "Discovery,Qualified,Proposal,Negotiation,Won,Lost",
  );
  assert.equal(
    Investment.join(),
    "Sourced,Screening,Diligence,Committee,Invested,Passed",
  );
  assert.equal(
    Fundraising.join(),
    "Target,Contacted,Meeting,Diligence,Soft circle,Signed,Declined",
  );
  assert.equal(closed.join(), "Won,Lost,Invested,Passed,Signed,Declined");
  assert.deepEqual(lost, ["Passed", "Lost", "Declined"]);
});

/** Node cannot read JSX, so Vite does, as for the page. */
async function views(t: TestContext): Promise<typeof Views> {
  const vite = await createServer({
    ...{ configFile: false, logLevel: "error", appType: "custom" },
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  return (await vite.ssrLoadModule("/src/views.tsx")) as typeof Views;
}
/** The words on it, and the element itself for a click. */
const wordsOf = (element: ReactElement) =>
  renderToStaticMarkup(element)
    .replaceAll(/<svg.*?<\/svg>/g, "")
    .replaceAll(/<[^>]+>/g, "|")
    .replaceAll(/\|+/g, "|");
/** Everything in what a component gives that can be clicked. */
function clicks(node: unknown): (() => void)[] {
  if (Array.isArray(node)) return node.flatMap(clicks);
  if (typeof node !== "object" || node === null || !("props" in node))
    return [];
  const { onClick, children } = node.props as {
    onClick?: () => void;
    children?: unknown;
  };
  return [...(onClick ? [onClick] : []), ...clicks(children)];
}

test("the views show names, dates and money, and say what was clicked", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-05-02T12:00:00Z"),
  });
  const { api, viewer, url } = await local(t);
  const { Avatar, Board, Queue, Timeline, initials, money, shortDate } =
    await views(t);
  assert.equal(initials("Noor van  Khan"), "NV");
  assert.equal(shortDate("2026-05-01T23:59:00Z"), "May 1");
  assert.equal(money(123456, "EUR"), "€1,234.56");
  assert.equal(money(500), "$5.00");
  assert.equal(wordsOf(createElement(Avatar, { name: "Noor Khan" })), "|NK|");

  const { id: companyId } = await api.create("companies", { name: "Lumen" });
  const person = await api.create("people", { name: "Noor", companyId });
  const deal = { companyId, pipeline: "Sales", stage: "Discovery" } as const;
  const { id: dealId } = await api.create("deals", {
    ...{ ...deal, name: "Renewal", amount: 12500 },
  });
  await api.create("deals", { ...deal, name: "Bare" });
  const dates = { late: "2026-05-01", now: "2026-05-02", soon: "2026-05-03" };
  for (const [name, due] of Object.entries(dates))
    await api.create("tasks", {
      name,
      due,
      timeZone: "UTC",
      dealIds: [dealId],
    });
  await api.create("tasks", {
    ...{
      name: "waiting",
      due: "2026-05-09",
      timeZone: "UTC",
      status: "Waiting",
    },
    ...{ personIds: [person.id], snoozeUntil: "2026-05-04" },
  });
  await api.create("tasks", {
    name: "over",
    due: "2026-05-09",
    status: "Done",
  });
  await api.create("interactions", {
    ...{ name: "Intro", channel: "Call", occurredAt: "2026-05-01T12:00:00Z" },
  });
  const workspace = await api.workspace();
  const opened: string[] = [];
  const onOpen = ({ name }: { name: string }) => void opened.push(name);
  const show = <P extends object>(view: FunctionComponent<P>, props: P) => {
    const words = wordsOf(createElement(view, props));
    for (const click of clicks((view as (props: P) => unknown)(props))) click();
    return words;
  };

  const onToggle = ({ name }: { name: string }) =>
    void opened.push(`toggle ${name}`);
  const tasks = [...workspace.tasks].reverse();
  const queue = show(Queue, { workspace, tasks, onOpen, onToggle });
  for (const row of [
    "|late|Alex|May 1|",
    "|now|Alex|Today|",
    "|soon|Alex|Tomorrow|",
    "|waiting|Noor · Lumen · Waiting · Snoozed to May 4|May 9|",
    "|over|Alex|Done|",
  ])
    assert.ok(queue.includes(row), `${row} in ${queue}`);
  assert.deepEqual(opened.splice(0).slice(0, 2), ["toggle late", "late"]);
  assert.match(
    show(Queue, { workspace, tasks: [], onOpen, onToggle }),
    /No follow-ups/,
  );
  const viewed = await new CrmClient(url, viewer.token).workspace();
  assert.equal(viewed.me.role, "viewer");
  const locked = renderToStaticMarkup(
    createElement(Queue, { workspace: viewed, tasks, onOpen, onToggle }),
  );
  assert.equal(locked.match(/ disabled=""/g)?.length, tasks.length);

  const items = workspace.interactions;
  assert.match(show(Timeline, { items, onOpen }), /\|Intro\|May 1 · /);
  assert.deepEqual(opened.splice(0), ["Intro"]);
  assert.match(show(Timeline, { items: [], onOpen }), /No interactions yet/);

  const { deals } = workspace;
  const board = show(Board, { workspace, deals, pipeline: "Sales", onOpen });
  assert.match(board, /\|Discovery \|2\|/);
  assert.match(board, /\|Lumen\|Renewal\|\$125\.00\|late\|/);
  assert.match(board, /\|Lumen\|Bare\|\$0\.00\|No next step\|/);
  assert.deepEqual(opened.splice(0).sort(), ["Bare", "Renewal"]);
});
