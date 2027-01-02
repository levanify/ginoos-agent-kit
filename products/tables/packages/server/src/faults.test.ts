/** Something goes wrong once while the server works by itself. Afterwards it goes on, and nothing is sent twice. */
import type { Pretender } from "@agent-access/client/testing";
import { beforeEach, expect, test, vi } from "vitest";
import { listenTo, newBase, posts, receiver, setDeal } from "./crash/support.ts";
import { crew } from "./crew.ts";
import type { Settings } from "./server.ts";
import type { Mail } from "./services/mail.ts";
import { closing, newStore, serve, TestClock } from "./test-server.ts";

const origin = "http://localhost:4500",
  minute = 60_000,
  day = 24 * 60 * minute;
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  closing.push(() => errors.mockRestore());
});
/** What a driver says of a lost connection, and a mistake that nobody expected. */
const faults = {
  "a database that fails": () =>
    Object.assign(new Error("Connection terminated"), { code: "08006" }),
  "an unexpected error": () => new TypeError("This is not what somebody thought"),
};
type Fault = keyof typeof faults;

/** A server on a database where statements can be made to fail. */
async function office(settings: Partial<Settings> = {}, team = crew(origin)) {
  const kept = await newStore(),
    ann = team.join("ann"),
    clock = new TestClock();
  let fault: { readonly at: string; readonly as: Fault; left: number } | undefined;
  let silentAt: string | undefined;
  /** The functions of a database, or of a transaction in it. */
  const failing = <T extends object>(sql: T): T =>
    new Proxy(sql, {
      get: (of, name) => {
        const work: unknown = Reflect.get(of, name);
        if (typeof work !== "function") return work;
        return async (...given: readonly unknown[]) => {
          if (silentAt !== undefined && String(given[0]).includes(silentAt)) {
            silentAt = undefined;
            return new Promise(() => undefined);
          }
          if (fault !== undefined && fault.left > 0 && String(given[0]).includes(fault.at)) {
            fault.left--;
            throw faults[fault.as]();
          }
          return Reflect.apply(work, of, given);
        };
      },
    });
  const database: Settings["database"] = {
    ...failing({ all: kept.all, one: kept.one, run: kept.run }),
    all: (text, values) => failing(kept).all(text, values),
    one: (text, values) => failing(kept).one(text, values),
    run: (text, values) => failing(kept).run(text, values),
    transaction: (work, options) => kept.transaction((sql) => work(failing(sql)), options),
    close: kept.close,
  };
  const open = () => serve({ people: team.people, origin, clock, ...settings, database });
  let tables = await open();
  const ask =
    (headers: Record<string, string>) => async (method: string, path: string, body?: unknown) => {
      const response = await tables.app.request(path, {
        method,
        headers: { ...headers, Origin: origin, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    };
  const page = ask({ Cookie: ann.cookie }),
    base = await newBase(page);
  return {
    ...{ base, clock, page, team, ann, kept },
    share: async (who: Pretender) =>
      expect(await team.share(tables.app, ann.cookie, base.id, who, "editor")).toBe(200),
    line: async (who: Pretender) =>
      listenTo(
        await tables.app.request(`${base.path}/live?after=${await base.revision()}`, {
          headers: { Cookie: who.cookie },
        }),
      ),
    program: ask({ Authorization: `Bearer ${team.agent(ann)}` }),
    /** The next statements with this in them fail. */
    fail: (at: string, as: Fault, times = 1) => {
      fault = { at, as, left: times };
      return () => fault?.left;
    },
    /** The next statement with this in it never ends. */
    silence: (at: string) => {
      silentAt = at;
      return () => silentAt === undefined;
    },
    press: async (workflow: string) =>
      expect(
        (await page("POST", `${base.path}/press`, { workflow, records: ["r_ada"] })).status,
      ).toBe(200),
    run: async (workflow: string) => (await base.runs()).find((one) => one.workflow === workflow),
    /** Another server on the same database, as after a crash. */
    another: async () => {
      tables = await open();
    },
    stop: () => tables.close(),
  };
}
const both = Object.keys(faults) as Fault[];
const letter = (name: string) =>
  posts(name, "", {
    steps: [{ kind: "email", to: "ada@example.com", subject: "Hi", text: "{Name}" }],
  });

test.each(both)(
  "messages go on after %s as they are noted, and none is sent twice",
  async (kind) => {
    const far = await receiver(),
      { base, clock, fail, press, run } = await office({ sendTo: [far.host] }),
      at = (path: string) => far.got.filter(({ url }) => url === path);
    await base.edit(
      posts("A", `http://${far.host}/a`),
      posts("B", `http://${far.host}/b`),
      posts("C", `http://${far.host}/c`),
    );
    // As many as a base has on their way at once.
    const left = fail("DELETE FROM sends", kind, 2);
    await press("w_A");
    await press("w_B");
    await expect.poll(left).toBe(0);
    await press("w_C");
    await clock.pass(day);
    for (const name of ["w_A", "w_B", "w_C"])
      await expect.poll(() => run(name)).toMatchObject({ waiting: 0, problem: null });
    expect([at("/a").length, at("/b").length, at("/c").length]).toEqual([1, 1, 1]);
  },
);

test.each(both)("a message goes out after %s before it was sent", async (kind) => {
  const far = await receiver(),
    { base, clock, fail, press, run } = await office({ sendTo: [far.host] });
  await base.edit(posts("A", `http://${far.host}/a`));
  const left = fail("FROM secret_headers", kind);
  await press("w_A");
  await expect.poll(left).toBe(0);
  await clock.pass(day);
  await expect.poll(() => run("w_A")).toMatchObject({ waiting: 0, problem: null });
  expect(far.got).toHaveLength(1);
});

test.each(both)("a workflow that was lost to %s runs when it is asked for again", async (kind) => {
  const { base, fail, program } = await office();
  await base.edit(
    posts("Count", "", { steps: [{ kind: "add", table: "Log", values: { Text: "Counted" } }] }),
  );
  const press = () =>
    program("POST", `/v1/bases/${base.id}/workflows/run`, {
      ...{ workflow: "Count", records: ["r_ada"], changeId: "count-1" },
    });
  const left = fail("INSERT INTO runs", kind);
  expect(await press()).toMatchObject({ status: 500, body: { refused: "broken" } });
  expect(left()).toBe(0);
  const done = await press();
  expect(done).toMatchObject({ status: 200, body: { problem: null } });
  expect(await press()).toEqual(done);
  expect(await base.texts("t_log")).toEqual(["Counted"]);
});

test("a message that goes wrong each time is given up, and holds up no other", async () => {
  const far = await receiver(),
    { base, clock, fail, press, run } = await office({ sendTo: [far.host] });
  await base.edit(posts("A", `http://${far.host}/a`));
  const left = fail("FROM secret_headers", "an unexpected error", 5);
  await press("w_A");
  await clock.pass(day);
  expect(left()).toBe(0);
  await expect
    .poll(() => run("w_A"))
    .toMatchObject({ waiting: 0, problem: "Something went wrong on the server" });
  await press("w_A");
  await clock.pass(minute);
  expect(far.got).toHaveLength(1);
});

test.each(both)(
  "reports of changes go on after %s as one is noted, each once and in their order",
  async (kind) => {
    const far = await receiver(),
      { base, clock, fail, program } = await office({ sendTo: [far.host] });
    const address = `http://${far.host}/hook`;
    expect((await program("POST", `${base.v1}/change-webhooks`, { address })).status).toBe(200);
    const left = fail("DELETE FROM reports", kind);
    for (const deal of [2, 3]) await base.edit(setDeal(deal));
    await clock.pass(0);
    await expect.poll(left).toBe(0);
    await clock.pass(day);
    await expect.poll(() => far.got.length).toBeGreaterThan(1);
    const deals = far.got.map(({ body }) => JSON.parse(body).changes[0].values.Deal);
    expect(deals).toEqual([2, 3]);
    expect((await program("GET", `${base.v1}/change-webhooks`)).body.hooks).toMatchObject([
      { waiting: 0 },
    ]);
  },
);

test.each(both)("a report goes out after %s before it was sent", async (kind) => {
  const far = await receiver(),
    { base, clock, fail, program } = await office({ sendTo: [far.host] });
  const address = `http://${far.host}/hook`;
  expect((await program("POST", `${base.v1}/change-webhooks`, { address })).status).toBe(200);
  await base.edit(setDeal(2));
  const left = fail("FROM crowd", kind);
  await clock.pass(0);
  await expect.poll(left).toBe(0);
  await clock.pass(day);
  await expect.poll(() => far.got).toHaveLength(1);
});

test("after a host that never answers, the next messages and reports go out", async () => {
  const far = await receiver(({ url }, before) => (url !== "/fast" && before < 3 ? "waits" : 200)),
    { base, clock, press, program, run } = await office({ sendTo: [far.host] });
  const address = `http://${far.host}/hook`;
  expect((await program("POST", `${base.v1}/change-webhooks`, { address })).status).toBe(200);
  await base.edit(
    posts("Slow", `http://${far.host}/slow`),
    posts("Fast", `http://${far.host}/fast`),
  );
  await base.edit(setDeal(2));
  await press("w_Slow");
  await press("w_Slow");
  await press("w_Fast");
  await clock.pass(0);
  await expect.poll(far.waiting).toBe(3);
  await expect.poll(far.waiting).toBe(0);
  await expect.poll(async () => (await run("w_Fast")).waiting).toBe(0);
  await clock.pass(day);
  expect((await base.runs()).map(({ waiting, problem }) => ({ waiting, problem }))).toEqual(
    Array.from({ length: 3 }, () => ({ waiting: 0, problem: null })),
  );
  expect((await program("GET", `${base.v1}/change-webhooks`)).body.hooks).toMatchObject([
    { waiting: 0 },
  ]);
});

test.each(both)("an email that was taken is not sent again after %s", async (kind) => {
  const sent: string[] = [],
    { base, clock, fail, press, run } = await office({
      mail: async ({ to }) => void sent.push(to),
    });
  await base.edit(letter("Mail"));
  const left = fail("DELETE FROM sends", kind);
  await press("w_Mail");
  await expect.poll(left).toBe(0);
  await clock.pass(day);
  expect(await run("w_Mail")).toMatchObject({ waiting: 0, problem: null });
  expect(sent).toHaveLength(1);
});

const unknown = "It is not known whether the mail server took this, so it is not sent again";
test.each([
  [
    "the connection broke",
    Object.assign(new Error("Connection closed"), { code: "ECONNECTION", command: "CONN" }),
  ],
  [
    "the server said nothing",
    Object.assign(new Error("Timeout"), { code: "ETIMEDOUT", timeoutType: "SOCKET_TIMEOUT" }),
  ],
  [
    "a service over HTTP did not answer",
    new DOMException("The operation timed out", "TimeoutError"),
  ],
  ["whoever sends it says so", Object.assign(new Error("No answer"), { maybeTaken: true })],
])("an email is sent once and called unknown where %s", async (_, error) => {
  let tries = 0;
  const mail: Mail = async () => {
    tries++;
    throw error;
  };
  const { base, clock, press, run } = await office({ mail });
  await base.edit(letter("Mail"));
  await press("w_Mail");
  await clock.pass(day);
  expect(await run("w_Mail")).toMatchObject({ waiting: 0, problem: unknown });
  expect(tries).toBe(1);
});

test.each([
  ["there was no connection", { code: "ESOCKET", originalCode: "ECONNREFUSED" }],
  ["the server never greeted", { code: "ETIMEDOUT", timeoutType: "GREETING_TIMEOUT" }],
  ["the server said that it is busy", { code: "EMESSAGE", responseCode: 451 }],
])("an email is sent again where %s", async (_, why) => {
  let tries = 0;
  const mail: Mail = async () => {
    if (++tries === 1) throw Object.assign(new Error("No"), why);
  };
  const { base, clock, press, run } = await office({ mail });
  await base.edit(letter("Mail"));
  await press("w_Mail");
  await clock.pass(day);
  expect(await run("w_Mail")).toMatchObject({ waiting: 0, problem: null });
  expect(tries).toBe(2);
});

test("an email that was on its way when the program ended is not sent again, and the run says so", async () => {
  const sent: string[] = [],
    arrive: (() => void)[] = [];
  const mail: Mail = ({ to }) => {
    sent.push(to);
    return new Promise((done) => arrive.push(done));
  };
  const { base, clock, press, run, another } = await office({ mail });
  await base.edit(letter("Mail"));
  await press("w_Mail");
  await expect.poll(() => sent).toHaveLength(1);
  await another();
  await clock.pass(day);
  expect(sent).toHaveLength(1);
  expect(await run("w_Mail")).toMatchObject({ waiting: 0, problem: unknown });
  for (const done of arrive) done();
});

test("mail about news is sent once where nobody knows whether it was taken", async () => {
  let tries = 0;
  const mail: Mail = async () => {
    tries++;
    throw Object.assign(new Error("Timeout"), { code: "ETIMEDOUT", timeoutType: "SOCKET_TIMEOUT" });
  };
  const { base, clock, team, share } = await office({ mail }),
    ben = team.join("ben");
  await share(ben);
  await base.edit({
    edit: "addComment",
    table: "People",
    record: "r_ada",
    text: `<@${ben.id}> Look`,
  });
  await clock.pass(day);
  expect(tries).toBe(1);
});

test.each(both)("what is due is looked after also when %s as the server starts", async (kind) => {
  const { base, clock, fail, stop, another } = await office();
  await base.edit({
    ...{ edit: "addWorkflow", table: "People", id: "w_daily", name: "Daily", when: "schedule" },
    schedule: { every: "day", at: "12:00", zone: "UTC" },
    steps: [{ kind: "add", table: "Log", values: { Text: "Ran" } }],
  });
  await stop();
  const left = fail("FROM script_runs", kind);
  await another();
  await clock.pass(day);
  expect(left()).toBe(0);
  expect(await base.texts("t_log")).toEqual(["Ran"]);
});

test.each(both)("files that nobody used go also when %s at one of the bases", async (kind) => {
  const { clock, fail, page, kept } = await office();
  for (const title of ["One", "Two"]) {
    const { id } = (await page("POST", "/api/bases", { title })).body;
    await kept.run("INSERT INTO files (key, size, bytes) VALUES ($1, 1, 'x')", [id]);
    await kept.run(
      "INSERT INTO base_files VALUES ($1, 'x_1', '', 1, $1, '2020-01-01T00:00:00.000Z', false, 'p')",
      [id],
    );
  }
  const count = async () =>
      Number((await kept.one("SELECT count(*) AS count FROM base_files"))?.count),
    left = fail("DELETE FROM base_files", kind);
  await clock.pass(61 * minute);
  expect([left(), await count()]).toEqual([0, 1]);
  await clock.pass(61 * minute);
  expect(await count()).toBe(0);
});

test.each(both)("the look at who is here goes on after %s", async (kind) => {
  const { share, line, fail, kept, team } = await office({ checkEvery: 50 }),
    ben = team.join("ben");
  await share(ben);
  const open = await line(ben);
  await expect.poll(open.kinds).toContain("people");
  const left = fail("SELECT principal, role FROM shares", kind);
  await expect.poll(left).toBe(0);
  await kept.run("DELETE FROM shares WHERE principal = $1", [ben.in(team.home)]);
  await expect.poll(open.kinds).toContain("closed");
});

test("the look at who is here goes on after a database that never answers", async () => {
  const { share, line, silence, kept, team } = await office({ checkEvery: 50 }),
    ben = team.join("ben");
  await share(ben);
  const open = await line(ben);
  await expect.poll(open.kinds).toContain("people");
  const isSilent = silence("SELECT principal, role FROM shares");
  await expect.poll(isSilent).toBe(true);
  await kept.run("DELETE FROM shares WHERE principal = $1", [ben.in(team.home)]);
  await expect.poll(open.kinds, { timeout: 20_000 }).toContain("closed");
});

test("the look at who is here goes on also while nobody can say who somebody is", async () => {
  const team = crew(origin),
    [ben, cy] = [team.join("ben"), team.join("cy")];
  let isSilent = false,
    unanswered = 0;
  const who: Settings["people"]["who"] = (request) =>
    isSilent && request.headers.get("Cookie") === cy.cookie
      ? new Promise(() => unanswered++)
      : team.people.who(request);
  const { share, line, kept } = await office(
    { checkEvery: 50, people: { ...team.people, who } },
    team,
  );
  for (const one of [ben, cy]) await share(one);
  const [open, silent] = [await line(ben), await line(cy)];
  await expect.poll(open.kinds).toContain("people");
  isSilent = true;
  // A round that began before has heard of him already, so it has to be one that gets no answer.
  await expect.poll(() => unanswered).toBeGreaterThan(0);
  await kept.run("DELETE FROM shares WHERE principal = $1", [ben.in(team.home)]);
  await expect.poll(open.kinds).toContain("closed");
  // Their page opens the line again by itself.
  expect(silent.kinds()).toContain("closed");
});

test("AI that never answers is asked again, and holds up no other question", async () => {
  let asked = 0;
  const ai: Settings["ai"] = () =>
    ++asked === 1 ? new Promise(() => undefined) : Promise.resolve({ json: { value: "Short" } });
  const { base, clock } = await office({ ai });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  closing.push(() => vi.useRealTimers());
  const field = {
    id: "f_sum",
    name: "Sum",
    kind: "text",
    ai: { prompt: "Sum up {Name}", when: "changed" },
  };
  await base.edit({ edit: "addField", table: "People", field });
  await base.edit({
    edit: "setValues",
    table: "People",
    records: [{ id: "r_ada", values: { Name: "Ada L" } }],
  });
  await clock.pass(minute);
  expect(asked).toBe(1);
  await vi.advanceTimersByTimeAsync(5 * minute);
  await clock.pass(60 * minute);
  expect(asked).toBe(2);
  expect((await base.read()).base.tables.t_people.records.r_ada.values.f_sum).toBe("Short");
});
