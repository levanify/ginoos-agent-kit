/** What the page does with what happens, without a browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Item } from "../app/names.ts";
import type { Command, Dialog, Failure, Message, Model } from "../app/model.ts";
import { alertOf, start, update } from "../app/state.ts";
import type { Workspace } from "../src/model.ts";

const now = "2026-05-01T09:00:00.000Z";
const meta = { version: 1, createdBy: "m", createdAt: now, updatedAt: now };
const company = { ...meta, id: "c", ownerId: "m", name: "Lumen", notes: "" };
const workspace = (id = "m"): Workspace => ({
  me: { id, name: "Alex", role: "editor" },
  members: [],
  pipelines: {
    Sales: ["Discovery", "Lost"],
    Investment: ["Screening", "Passed"],
    Fundraising: ["Target", "Declined"],
  },
  ...{ companies: [company], people: [], deals: [] },
  ...{ interactions: [], tasks: [] },
});
const me = { organization: "o", organizations: [{ id: "o", name: "Team" }] };
const lumen: Item = { kind: "companies", record: company };
const over: Failure = {
  ...{ code: "signed_out", status: 401, message: "Sign in again." },
};

/** Sends messages one after the other, and remembers what each asked for. */
function desk(given = start()) {
  let model = given;
  let asked: readonly Command[] = [];
  const tell = (message: Message) => {
    [model, asked] = update(model, message);
    return asked;
  };
  return {
    tell,
    now: () => model,
    /** The dialog that is open, of one mode. */
    open<Mode extends Dialog["mode"]>(
      mode: Mode,
    ): Extract<Dialog, { mode: Mode }> {
      const { dialog } = model;
      assert.equal(dialog?.mode, mode);
      return dialog as Extract<Dialog, { mode: Mode }>;
    },
    /** The request that the last message asked for. */
    sent() {
      const command = asked.find((each) => each.do === "send");
      assert.ok(command?.do === "send");
      return command;
    },
    does: () => asked.map((command) => command.do),
    load: (id?: string) => {
      tell({ is: "sync" });
      const { asked: number } = model;
      return tell({
        ...{ is: "loaded", asked: number, me },
        workspace: workspace(id),
      });
    },
    fail: (failure: Failure) => {
      tell({ is: "sync" });
      return tell({ is: "not loaded", asked: model.asked, failure });
    },
  };
}
const loaded = () => {
  const page = desk();
  page.load();
  return page;
};
const data = { name: "Lumen", notes: "" };

test("only the last question for everything counts", () => {
  const page = desk();
  page.tell({ is: "sync" });
  page.tell({ is: "sync" });
  const late: Message = {
    ...{ is: "loaded", asked: 1, me },
    workspace: workspace(),
  };
  page.tell(late);
  assert.equal(page.now().loaded, undefined);
  page.tell({ ...late, asked: 2 });
  assert.equal(page.now().loaded?.workspace.me.id, "m");
  page.tell({ is: "sync" });
  page.tell({ is: "not loaded", asked: 2, failure: over });
  assert.equal(page.now().ended, false);
});

test("whose session ends sees nothing any more, and what they fill in stays until it is saved", () => {
  const page = loaded();
  page.tell({ is: "create", kind: "companies" });
  assert.deepEqual(page.fail(over), []);
  assert.equal(page.now().ended, true);
  // The network going away does not show it again, nor does somebody else.
  page.fail({ message: "Failed to fetch" });
  assert.equal(page.now().ended, true);
  page.load("somebody else");
  assert.equal(page.now().ended, true);
  assert.equal(page.now().loaded?.workspace.me.id, "m");
  page.load();
  assert.equal(page.now().ended, false);

  page.fail({ ...over, code: "forbidden", status: 403 });
  assert.deepEqual(page.tell({ is: "close" }), [{ do: "sign in again" }]);
});

test("without a form the page asks to sign in, once", () => {
  const page = loaded();
  assert.deepEqual(page.fail(over), [{ do: "sign in again" }]);
  assert.deepEqual(page.fail(over), []);
  const outside = desk();
  assert.deepEqual(outside.fail(over), [{ do: "sign in again" }]);
  // A CRM of its own asks for a token instead.
  const local = desk();
  const wrong: Failure = { message: "No", code: "unauthorized", status: 401 };
  assert.deepEqual(local.fail(wrong), []);
});

test("who left the organization of a tab goes on in another one, but only when the page opens", () => {
  const left: Failure = { message: "No", code: "forbidden", status: 403 };
  const page = desk(start("old"));
  page.fail(left);
  assert.deepEqual(page.does(), ["forget organization", "load"]);
  assert.equal(page.now().organization, undefined);
  const open = desk(start("old"));
  open.load();
  assert.deepEqual(open.fail(left), [{ do: "sign in again" }]);
  assert.equal(open.now().organization, "old");
});

test("a second click while something is saved does nothing", () => {
  const page = loaded();
  page.tell({ is: "create", kind: "companies" });
  page.tell({ is: "submit", data, key: "one" });
  assert.deepEqual(page.sent().call, {
    ...{ method: "POST", path: "companies", data: page.sent().call.data },
    key: "one",
  });
  assert.deepEqual(page.tell({ is: "submit", data, key: "two" }), []);
  assert.deepEqual(page.tell({ is: "import", key: "three" }), []);
});

test("a save closes its own dialog, says so for a while, and asks for news", () => {
  const page = loaded();
  page.tell({ is: "create", kind: "companies" });
  page.tell({ is: "submit", data, key: "one" });
  // Somebody opened another record before the answer came.
  page.tell({ is: "open", item: lumen });
  const record = { id: "n", version: 1 };
  page.tell({ is: "saved", at: 0, record, key: "new" });
  assert.deepEqual(page.does(), ["wait", "load"]);
  page.open("view");
  assert.deepEqual(
    [page.now().notice, page.now().saving],
    ["Saved", undefined],
  );
  const notice = page.now().notices;
  page.tell({ is: "said", notice: notice - 1 });
  assert.equal(page.now().notice, "Saved");
  page.tell({ is: "said", notice });
  assert.equal(page.now().notice, "");
});

test("without an answer the same key is used again, and what was typed since becomes an edit", () => {
  const page = loaded();
  page.tell({ is: "create", kind: "companies" });
  page.tell({ is: "submit", data, key: "one" });
  const failure = { message: "Failed to fetch" };
  page.tell({ is: "not saved", at: 0, failure });
  assert.equal(page.now().failed?.why, "Failed to fetch");
  const typed = { ...data, name: "Lumen Labs" };
  page.tell({ is: "submit", data: typed, key: "two" });
  assert.deepEqual([page.sent().at, page.sent().call.key], [0, "one"]);

  // The first one had been saved after all: it is asked again, and gives the record.
  const used: Failure = { message: "Used", code: "key_reused", status: 409 };
  page.tell({ is: "not saved", at: 0, failure: used });
  assert.equal(page.sent().at, 1);
  assert.deepEqual(page.sent().call.key, "one");
  const record = { id: "n", version: 1 };
  page.tell({ is: "saved", at: 1, record, key: "three" });
  assert.deepEqual(page.sent().call, {
    ...{ method: "PATCH", path: "companies/n", key: "three" },
    data: { version: 1, changes: { name: "Lumen Labs" } },
  });
  page.tell({ is: "saved", at: 0, record: { id: "n", version: 2 }, key: "4" });
  assert.equal(page.now().dialog, undefined);
});

test("a refusal frees the key, and whoever is not let in keeps it", () => {
  const page = loaded();
  page.tell({ is: "create", kind: "companies" });
  page.tell({ is: "submit", data, key: "one" });
  const invalid: Failure = { message: "No", code: "invalid", status: 400 };
  page.tell({ is: "not saved", at: 0, failure: invalid });
  page.tell({ is: "submit", data, key: "two" });
  assert.equal(page.sent().call.key, "two");
  page.tell({ is: "not saved", at: 0, failure: over });
  assert.deepEqual([page.now().ended, page.now().failed], [true, undefined]);
  page.load();
  page.tell({ is: "submit", data, key: "three" });
  assert.equal(page.sent().call.key, "two");
});

test("what was saved for others to see cannot become private in the same form", () => {
  const page = loaded();
  page.tell({ is: "create", kind: "tasks" });
  const task = { ...data, due: "2026-05-01", private: false, personIds: [] };
  page.tell({ is: "submit", data: task, key: "one" });
  page.tell({ is: "not saved", at: 0, failure: { message: "Gone" } });
  page.tell({ is: "submit", data: { ...task, private: true }, key: "two" });
  const used: Failure = { message: "Used", code: "key_reused", status: 409 };
  page.tell({ is: "not saved", at: 0, failure: used });
  const record = { id: "t", version: 1 };
  page.tell({ is: "saved", at: 1, record, key: "three" });
  assert.deepEqual(page.does(), ["load"]);
  assert.match(page.now().failed?.why ?? "", /others can see it/);
  // The form knows now that it is saved, and says so again.
  page.tell({ is: "submit", data: { ...task, private: true }, key: "four" });
  assert.match(page.now().failed?.why ?? "", /others can see it/);
  page.tell({ is: "submit", data: task, key: "five" });
  assert.equal(page.now().dialog, undefined);
});

test("wrong input is said in the form, with every field, and nothing is sent", () => {
  const page = loaded();
  page.tell({ is: "create", kind: "people" });
  const wrong = { name: " ", email: "a@b", notes: "" };
  page.tell({ is: "submit", data: wrong, key: "one" });
  assert.deepEqual(page.does(), ["load"]);
  const why = page.now().failed?.why ?? "";
  assert.match(why, /name Too small.*, email Invalid email address/);
  assert.equal(alertOf(page.now()), "");
  // Closed, it is over. Of another form that was closed before, it is said on the page.
  page.tell({ is: "close" });
  assert.equal(page.now().failed, undefined);
});

test("what failed after its form was closed is said on the page", () => {
  const page = loaded();
  page.tell({ is: "create", kind: "companies" });
  page.tell({ is: "submit", data, key: "one" });
  page.tell({ is: "close" });
  page.tell({ is: "not saved", at: 0, failure: { message: "Gone" } });
  assert.equal(alertOf(page.now()), "Gone");
  page.tell({ is: "visit", page: "people" });
  assert.equal(alertOf(page.now()), "");
  page.fail({ message: "Failed to fetch" });
  assert.equal(
    alertOf(page.now()),
    "This page could not be brought up to date. Failed to fetch",
  );
});

test("a new deal starts in the pipeline that is open, at its first stage", () => {
  const page = loaded();
  page.tell({ is: "choose pipeline", pipeline: "Investment" });
  const { pipeline } = page.now();
  page.tell({ is: "create", kind: "deals", draft: { pipeline } });
  const { choices } = page.open("edit");
  assert.deepEqual(
    [choices.pipeline, choices.stage, choices.roles],
    ["Investment", "Screening", []],
  );
  page.tell({ is: "change form", choices: { stage: "Passed" } });
  assert.equal(page.open("edit").choices.stage, "Passed");
  assert.equal(page.open("edit").choices.pipeline, "Investment");
});

test("history is shown only in the dialog that asked for it", () => {
  const page = loaded();
  page.tell({ is: "open", item: lumen });
  const { id } = page.open("view");
  assert.deepEqual(page.tell({ is: "ask history" }), [
    { do: "read history", from: id, item: lumen },
  ]);
  page.tell({ is: "open", item: lumen });
  page.tell({ is: "history", from: id, changes: [] });
  page.open("view");
  page.tell({ is: "history", from: id + 1, changes: [] });
  page.open("history");
});

test("of several files the last one is imported, and what it says is what is shown", () => {
  const page = loaded();
  page.tell({ is: "open import" });
  const file = new File(["name"], "people.csv");
  const [one] = page.tell({ is: "choose file", file });
  const [two] = page.tell({ is: "choose file", file });
  assert.ok(one?.do === "read file" && two?.do === "read file");
  const preview = { rows: [], added: 0, dryRun: true } as const;
  const read = { is: "file read", from: one.from } as const;
  const answer = { preview: { ...preview, rows: [] } };
  page.tell({ ...read, ...answer, chosen: two.chosen, csv: "second" });
  page.tell({ ...read, ...answer, chosen: one.chosen, csv: "first" });
  page.tell({ is: "import", key: "one" });
  assert.deepEqual(page.sent().call.data, { csv: "second", commit: true });
  // Without a file there is nothing to import.
  page.tell({ is: "saved", at: 0, record: undefined, key: "x" });
  page.tell({ is: "open import" });
  assert.deepEqual(page.tell({ is: "import", key: "two" }), []);
});

test("Escape and a visit close what is in the way", () => {
  const page = loaded();
  const is = (model: Model) => [model.menu, model.choosing, model.query];
  for (const close of [
    { is: "escape" },
    { is: "create", kind: "tasks" },
  ] satisfies Message[]) {
    page.tell({ is: "press New" });
    page.tell({ is: "search", query: "noor" });
    page.tell(close);
    assert.deepEqual(is(page.now()), [false, false, ""]);
  }
  page.tell({ is: "open menu" });
  page.tell({ is: "visit", page: "tasks", tab: "Due" });
  const { menu, page: shown, tab } = page.now();
  assert.deepEqual([menu, shown, tab], [false, "tasks", "Due"]);
});
