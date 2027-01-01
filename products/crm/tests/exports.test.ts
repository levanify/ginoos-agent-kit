/** What other apps import, from the client and for React. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { Effect, Fiber, type Schema } from "effect";
import { TestClock } from "effect/testing";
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
import {
  ContextOf,
  call,
  Everything,
  History,
  Imported,
  ListOf,
  Myself,
  RowOf,
} from "../src/effect.ts";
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

test("an answer that is none of CRM is an error that programs can catch and read", async (t) => {
  const { url, a } = await local(t);
  const crm = new CrmClient(url, a.token);
  const page = "<html><body><h1>502 Bad Gateway</h1></body></html>";
  const none = (status: number) =>
    `This is no answer of CRM (status ${status}). Check the address, or try again soon.`;
  const silent = (status: number) =>
    `CRM refused this and gave no reason (status ${status}).`;
  for (const [body, status, code, as, message] of [
    [page, 502, "internal", 502, none(502)],
    ["Internal Server Error", 500, "internal", 500, none(500)],
    ["", 504, "internal", 504, none(504)],
    ["null", 500, "internal", 500, none(500)],
    ["<html>Sign in to the network</html>", 200, "internal", 500, none(200)],
    ["{}", 500, "internal", 500, silent(500)],
    ['{"code":"stale"}', 409, "stale", 409, silent(409)],
    ['{"error":{"why":"x"}}', 400, "internal", 400, silent(400)],
  ] as const) {
    const answer = async () => new Response(body, { status });
    const fake = t.mock.method(globalThis, "fetch", answer);
    await assert.rejects(crm.workspace(), (error) => {
      assert.ok(error instanceof CrmError, body);
      assert.deepEqual(
        [error.code, error.status, error.message],
        [code, as, message],
      );
      return true;
    });
    fake.mock.restore();
  }
  // Nobody answered at all: what the network says stays as it is.
  const nobody = new CrmClient("http://127.0.0.1:1", a.token);
  await assert.rejects(nobody.workspace(), TypeError);
});

test("a program on Effect gets records, typed refusals and lost connections", async (t) => {
  const { url, a } = await local(t);
  const crm = { url, token: a.token };
  const asked = Effect.gen(function* () {
    const { organization } = yield* call(
      crm,
      { method: "GET", path: "me" },
      Myself,
    );
    const data = { name: "Lumen" };
    const add = { method: "POST", path: "companies", data, key: "one" };
    const made = yield* call(crm, add, RowOf("companies"));
    // The same key gives the same record.
    assert.deepEqual(yield* call(crm, add, RowOf("companies")), made);
    const get = <A>(path: string, answer: Schema.ConstraintDecoder<A>) =>
      call(crm, { method: "GET", path }, answer);
    const at = `companies/${made.id}`;
    const { items, total } = yield* get("companies", ListOf("companies"));
    assert.deepEqual([items, total], [[made], 1]);
    const { record } = yield* get(`${at}/context`, ContextOf("companies"));
    assert.deepEqual(record, made);
    assert.equal((yield* get(`${at}/history`, History)).length, 1);
    assert.equal((yield* get("workspace", Everything)).companies.length, 1);
    const csv = { csv: "name,email,company\nNoor,,", commit: false };
    const load = { method: "POST", path: "import", data: csv, key: "two" };
    assert.equal((yield* call(crm, load, Imported)).rows.length, 1);
    return organization;
  });
  assert.ok(await Effect.runPromise(asked));
  const failed = (connection: typeof crm) =>
    call(connection, { method: "GET", path: "me" }, Myself).pipe(
      Effect.flip,
      Effect.runPromise,
    );
  const refused = await failed({ url, token: "wrong" });
  assert.ok(refused._tag === "Refused");
  assert.deepEqual([refused.code, refused.status], ["unauthorized", 401]);
  // Nothing listens on port 1.
  const lost = await failed({ ...crm, url: "http://127.0.0.1:1" });
  assert.ok(lost._tag === "NoAnswer");
  assert.equal(lost.status, undefined);
  // Whether something behind a proxy was saved is not known, so that is no refusal.
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("<html>", { status: 502 }),
  );
  const hidden = await failed(crm);
  assert.ok(hidden._tag === "NoAnswer");
  assert.equal(hidden.status, 502);
});

for (const [what, answer] of [
  ["nothing", () => new Promise<Response>(() => {})],
  [
    "half an answer",
    async () =>
      new Response(
        new ReadableStream({ start: (half) => half.enqueue(Buffer.from("{")) }),
      ),
  ],
] as const)
  test(`a program does not wait without end for ${what}`, async (t) => {
    let signal: AbortSignal | null | undefined;
    t.mock.method(globalThis, "fetch", (_: string, init: RequestInit) => {
      signal = init.signal;
      return answer();
    });
    const asked = Effect.gen(function* () {
      const me = { method: "GET", path: "me" };
      const waiting = yield* Effect.forkChild(
        Effect.flip(call({ url: "http://crm" }, me, Myself)),
      );
      yield* TestClock.adjust("2 minutes");
      return yield* Fiber.join(waiting);
    });
    const late = await Effect.runPromise(
      Effect.provide(asked, TestClock.layer()),
    );
    assert.match(late.message, /did not answer within 2 minutes/);
    assert.ok(signal?.aborted);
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
