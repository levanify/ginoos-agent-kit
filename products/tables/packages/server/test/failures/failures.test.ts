/** What goes wrong with every server one day. `tried` says how this one is tried, and what is left out and why. */
import { testDatabase } from "@miso-agent-stack/database/testing";
import {
  type Example,
  failureTests,
  type Thing,
  type Tried,
  type World,
} from "@miso-agent-stack/testing/failures";
import { describe, test } from "vitest";
import type { ActionName } from "../../src/actions/index.ts";
import { openStore } from "../../src/store.ts";
import { heard, hostOf, port } from "./far.ts";
import { atPage, edited, endOf, leaf, lookedBack, named, sencha, shop, teas } from "./shop.ts";
import { workbook } from "./workbook.ts";

const text = (said: string) => Buffer.from(said).toString("base64");
/** Nobody can take away what somebody has of their own. */
const own = {
  keeps: "It is about what whoever asks has themselves.",
  apart: "It finds only what is theirs.",
};
const opened = { remembers: "A base stays in memory while somebody works with it." };
const ofBase = { ...opened, on: shop, input: ({ base }: Thing) => ({ base }) };
const ofTeas = { ...opened, on: shop, input: teas };

const renaming: Example = {
  on: shop,
  input: ({ base }, title) => ({ base, title }),
  happened: async ({ call }, { base }) =>
    (await call("read_base", { base })).title === "Tea shop" ? 0 : 1,
};
const reading: Partial<Record<ActionName, Example>> = {
  rename_base: renaming,
  list_bases: { ...own, input: () => ({}) },
  list_edits: { ...own, input: () => ({}) },
  list_functions: { ...own, input: () => ({}) },
  read_notifications: { ...own, input: () => ({}) },
  notification_settings: { ...own, input: () => ({}) },
  read_base: ofBase,
  export_base: ofBase,
  base_history: ofBase,
  read_trash: { ...ofBase, on: lookedBack },
  workflow_runs: ofBase,
  list_connections: ofBase,
  list_change_webhooks: ofBase,
  ai_waiting: ofBase,
  list_synced_tables: ofBase,
  read_records: ofTeas,
  export_csv: ofTeas,
  export_excel: ofTeas,
  read_record: {
    ...opened,
    on: shop,
    input: leaf,
  },
  record_history: { ...opened, on: lookedBack, input: sencha },
  record_comments: { ...opened, on: shop, input: sencha },
  summarize_records: {
    ...opened,
    on: shop,
    input: (thing) => ({ ...teas(thing), measure: { how: "sum", field: "Left" } }),
  },
  find_duplicates: {
    ...opened,
    on: shop,
    input: (thing) => ({ ...teas(thing), fields: ["Name"] }),
  },
  preview_replace: {
    ...opened,
    on: shop,
    input: (thing) => ({ ...teas(thing), find: "Sencha", replace: "Matcha" }),
  },
  try_workflow: {
    ...opened,
    on: shop,
    input: ({ base }) => ({ base, workflow: "Count", record: "r_sencha" }),
  },
  read_file: {
    ...opened,
    async on(world) {
      const { base } = await shop(world),
        about = { ...sencha({ base }), field: "Photo", name: "leaf.txt", content: text("A leaf") },
        { file } = await world.call("add_file", about);
      return { base, file: file.id };
    },
  },
  edit_outcome:
    "Only the connection that made an edit finds it, so the others here cannot be tried.",
};

/** What can be done only once in a base of its own needs no other ID for each. */
const changeId = "once";
const changing: Partial<Record<ActionName, Example>> = {
  read_base: ofBase,
  edit_base: {
    on: shop,
    input: ({ base, revision }, text) => ({
      ...{ base, revision, says: `Sold ${text}`, changeId: text },
      edits: [{ edit: "addRecords", table: "Teas", records: [{ values: { Name: text } }] }],
    }),
    happened: named,
  },
  undo_change: {
    on: (world) =>
      edited(world, {
        edit: "setValues",
        table: "Teas",
        records: [{ id: "r_sencha", values: { Left: 2 } }],
      }),
    input: ({ base, change }) => ({ base, change, changeId }),
    keeps: "Only whoever made a change can take it back.",
    happened: async ({ call }, { base }) => {
      const { changes } = await call("base_history", { base });
      return changes.filter(({ undoes }: Thing) => undoes !== undefined).length;
    },
  },
  restore_version: {
    on: (world) => edited(world, { edit: "changeTable", table: "Teas", name: "Tees" }),
    input: ({ base }) => ({ base, revision: 1, changeId }),
    happened: async ({ call }, { base, revision }) => {
      const { changes } = await call("base_history", { base });
      return changes.filter((one: Thing) => one.revision > revision).length;
    },
  },
  bring_back: {
    async on(world) {
      const { base } = await edited(world, {
          edit: "deleteRecords",
          table: "Teas",
          records: ["r_sencha"],
        }),
        { items } = await world.call("read_trash", { base });
      return { base, item: items[0].item };
    },
    input: ({ base, item }) => ({ base, items: [item], changeId }),
    happened: (world, thing) => named(world, thing, "Sencha"),
  },
  replace_text: {
    on: shop,
    input: (thing, text) => ({
      ...{
        ...teas(thing),
        revision: thing.revision,
        find: "Sencha",
        replace: text,
        changeId: text,
      },
    }),
    happened: named,
    behind: ["changed_since", "no_change"],
  },
};
/** What comes into a base from elsewhere. */
const arriving: Partial<Record<ActionName, Example>> = {
  read_base: ofBase,
  import_csv: {
    on: shop,
    input: ({ base }, text) => ({ base, name: text, csv: "Cup,Size\nBlue,2\n", changeId: text }),
    happened: tablesNamed,
  },
  import_excel: {
    on: shop,
    input: ({ base }, text) => ({ base, excel: workbook(text), changeId: text }),
    happened: tablesNamed,
  },
  import_records: {
    on: shop,
    input: (thing, text) => ({ ...teas(thing), csv: `Name,Left\n${text},9\n`, changeId: text }),
    happened: named,
  },
  add_file: {
    on: shop,
    input: (thing, name) => ({
      ...{
        ...sencha(thing),
        field: "Photo",
        name: `${name}.txt`,
        content: text(`Leaf ${name}`),
        changeId: name,
      },
    }),
    // Both change the same field, and the second has to see what the first did.
    behind: ["changed_since"],
    happened: async ({ call }, thing, name) => {
      const { record } = await call("read_record", leaf(thing)),
        files: readonly { readonly name: string }[] = record.values.Photo ?? [];
      return files.filter((file) => file.name === `${name}.txt`).length;
    },
  },
  add_comment_file: {
    on: shop,
    input: (thing, said) => ({
      ...{ ...sencha(thing), text: said, name: "bill.txt", content: text(said), changeId: said },
    }),
    happened: async ({ call }, thing, said) => {
      const { threads } = await call("record_comments", sencha(thing));
      return threads
        .flatMap(({ comments }: Thing) => comments)
        .filter((one: Thing) => one.text === said).length;
    },
  },
};
/** Another base that is filled from the shop. */
async function shelf(world: World): Promise<Thing> {
  const from = await shop(world),
    { tables } = await world.call("read_base", { base: from.base }),
    { base } = await world.call("create_base", { title: "Shelf" }),
    view = { base: from.base, table: "Teas", view: tables[0].views[0].id };
  return { base, from: from.base, view };
}
async function filled(world: World): Promise<Thing> {
  const { base, from, view } = await shelf(world),
    { table } = await world.call("add_synced_table", { base, name: "Filled", view });
  return { base, from, table, updated: await updatedAt(world, base) };
}
const updatedAt = async ({ call }: World, base: string) =>
  (await call("list_synced_tables", { base })).syncs[0].updated;
/** A link to the only view of the shop. */
async function linked(world: World): Promise<Thing> {
  const { base, view } = await viewed(world),
    { id } = await world.call("share_view", { base, table: "Teas", view });
  return { base, link: id };
}
async function viewed(world: World): Promise<Thing> {
  const { base } = await shop(world),
    { tables } = await world.call("read_base", { base });
  return { base, view: tables[0].views[0].id };
}
const linksOf = async ({ call }: World, { base }: Thing): Promise<readonly Thing[]> =>
  (await call("list_view_links", { base })).links;
const reachOf = ({ call }: World, { base }: Thing) => call("list_connections", { base });
const slack = {
  ...{ app: "slack", address: `http://${hostOf("slack")}/` },
};
/** Whoever reads these needs the right to write too, because anybody who has an address can open it. */
const links: Partial<Record<ActionName, Example>> = {
  list_view_links: ofBase,
  share_view: {
    on: viewed,
    input: ({ base, view }, text) => ({
      ...{ base, view, table: "Teas", ends: endOf(text), changeId: text },
    }),
    happened: async (world, thing, text) =>
      (await linksOf(world, thing)).filter(({ ends }) => ends === endOf(text)).length,
  },
  change_view_link: {
    on: linked,
    input: ({ base, link }, text) => ({ base, link, ends: endOf(text) }),
    happened: async (world, thing) => ((await linksOf(world, thing))[0]?.ends ? 1 : 0),
  },
};
/** What is asked says all of what it will be, and the last one counts. So these look at whether it is still as it was. */
const settling: Partial<Record<ActionName, Example>> = {
  read_base: ofBase,
  set_form_password: {
    on: shop,
    input: ({ base }, password) => ({ base, form: "Ask", password }),
    happened: async ({ call }, { base }) =>
      (await call("read_base", { base })).forms[0].hasPassword ? 1 : 0,
  },
  make_webhook: {
    on: shop,
    input: ({ base }) => ({ base, workflow: "Delivery" }),
    happened: async (world, { base }) => (await webhooks(world, base)).length,
  },
  set_secret_header: {
    on: async (world) => ({
      ...(await shop(world)),
      host: hostOf("secret"),
    }),
    input: ({ base, host }, text) => ({ base, host, name: text, value: text }),
    happened: async (world, thing, text) =>
      (await reachOf(world, thing)).secretHeaders.filter(({ name }: Thing) => name === text).length,
  },
  set_connection: {
    on: async (world) => ({ ...(await shop(world)), ...slack }),
    input: ({ base, app, address }, name) => ({ base, app, address, name }),
    happened: async (world, thing, text) =>
      (await reachOf(world, thing)).connections.filter(({ name }: Thing) => name === text).length,
  },
  remove_connection: {
    async on(world) {
      const { base } = await shop(world);
      await world.call("set_connection", { base, name: "Sales", ...slack });
      return { base };
    },
    input: ({ base }) => ({ base, name: "Sales" }),
    happened: async (world, thing) => 1 - (await reachOf(world, thing)).connections.length,
    again: ["not_there"],
  },
  add_change_webhook: {
    on: shop,
    input: ({ base }, text) => ({
      ...{ base, address: `http://${hostOf(text)}/`, changeId: text },
    }),
    happened: async ({ call }, { base }, text) => {
      const { hooks } = await call("list_change_webhooks", { base });
      return hooks.filter(({ host }: Thing) => host === hostOf(text)).length;
    },
  },
  remove_change_webhook: {
    async on(world) {
      const { base } = await shop(world),
        address = `http://${hostOf("hook")}/`;
      return { base, hook: (await world.call("add_change_webhook", { base, address })).hook };
    },
    input: ({ base, hook }) => ({ base, hook }),
    happened: async ({ call }, { base }) =>
      1 - (await call("list_change_webhooks", { base })).hooks.length,
    again: ["not_there"],
  },
  remove_view_link: {
    on: linked,
    input: ({ base, link }) => ({ base, link }),
    happened: async (world, thing) => 1 - (await linksOf(world, thing)).length,
    again: ["not_there"],
  },
};
/** The same for what a base is filled from, what runs beside it, what people are told, and bases that are new. */
const working: Partial<Record<ActionName, Example>> = {
  read_base: ofBase,
  add_synced_table: {
    on: shelf,
    input: ({ base, view }, name) => ({ base, view, name }),
    happened: tablesNamed,
    // "There is a table called ... already" says it.
    again: ["invalid"],
  },
  change_synced_table: {
    // "It is being updated right now" says it.
    again: ["too_many"],
    on: filled,
    input: ({ base, table }) => ({ base, table, keeps: true }),
    happened: async ({ call }, { base }) =>
      (await call("list_synced_tables", { base })).syncs[0].keeps ? 1 : 0,
  },
  update_synced_table: {
    // "It is being updated right now" says it.
    again: ["too_many"],
    on: filled,
    input: ({ base, table }) => ({ base, table }),
    happened: async (world, { base, updated }) =>
      (await updatedAt(world, base)) === updated ? 0 : 1,
    keeps: "The table is brought up to its source soon anyway, as whoever set that up.",
  },
  run_ai_field: {
    on: shop,
    input: (thing) => ({ ...teas(thing), field: "Summary" }),
    happened: async ({ call }, { base }) => (await call("ai_waiting", { base })).fields.length,
  },
  cancel_ai: {
    async on(world) {
      const { base } = await shop(world);
      await world.call("run_ai_field", { ...teas({ base }), field: "Summary" });
      return { base };
    },
    input: (thing) => ({ ...teas(thing), field: "Summary" }),
    happened: async ({ call }, { base }) => 1 - (await call("ai_waiting", { base })).fields.length,
  },
  run_workflow: {
    on: shop,
    input: ({ base }) => ({ base, workflow: "Count", changeId }),
    happened: (world, thing) => named(world, thing, "Counted"),
  },
  watch_record: {
    async on(world) {
      const { base } = await shop(world);
      await world.call("watch_record", { ...sencha({ base }), on: false });
      return { base };
    },
    input: sencha,
    happened: async ({ call }, thing) =>
      (await call("record_comments", sencha(thing))).watching ? 1 : 0,
  },
  set_notification_settings: {
    ...own,
    async on({ call }) {
      await call("set_notification_settings", { off: [] });
      return {};
    },
    input: () => ({ off: ["comment"] }),
    happened: async ({ call }) => (await call("notification_settings", {})).off.length,
  },
  mark_notifications_read: {
    ...own,
    async on(world) {
      const { base, revision } = await shop(world),
        text = `Look, ${world.more.ann}`;
      await share(world, base);
      await world.call(
        "edit_base",
        {
          ...{ base, revision, says: "Ask" },
          edits: [{ edit: "addComment", table: "Teas", record: "r_sencha", text }],
        },
        world.callers.losing,
      );
      const { notifications } = await world.call("read_notifications", {});
      return { id: notifications[0].id };
    },
    input: ({ id }) => ({ ids: [id] }),
    happened: async ({ call }, { id }) => {
      const { notifications } = await call("read_notifications", {});
      return notifications.some((one: Thing) => one.id === id) ? 0 : 1;
    },
  },
  create_base: {
    ...own,
    input: (_, title) => ({ title, changeId: title }),
    happened: basesCalled,
  },
  import_base: {
    ...own,
    on: async (world) => world.call("export_base", { base: (await shop(world)).base }),
    input: ({ file }, title) => ({ file, title, changeId: title }),
    happened: basesCalled,
  },
  duplicate_base: {
    on: shop,
    input: ({ base }, title) => ({ base, title, changeId: title }),
    happened: basesCalled,
  },
};
/** How many bases have this title. */
async function basesCalled({ call }: World, _: Thing, title: string): Promise<number> {
  return (await call("list_bases", { text: title })).bases.length;
}
/** Of a page, because agents do not see them. */
async function webhooks(world: World, base: string): Promise<readonly unknown[]> {
  return (await atPage(world, "GET", `/api/bases/${base}/secrets`)).webhooks;
}
const share = (world: World, base: string) =>
  atPage(world, "POST", `/api/bases/${base}/sharing`, {
    principal: world.more.ben,
    role: "editor",
  });

/** How many tables have this name. */
async function tablesNamed({ call }: World, { base }: Thing, name: string): Promise<number> {
  const { tables } = await call("read_base", { base });
  return tables.filter((table: Thing) => table.name === name).length;
}

const about: Omit<Tried, "actions"> = {
  program: new URL("program.ts", import.meta.url),
  env: { FAR_PORT: String(port) },
  database: testDatabase,
  losing: {
    give: async (world, { base, from }) => {
      if (base) await share(world, base);
      if (from) await share(world, from);
    },
    take: (world, { base }) =>
      atPage(world, "DELETE", `/api/bases/${base}/sharing`, { principal: world.more.ben }),
  },
  programs: "Agent Tables starts no other programs.",
  // Workflows send what they write, and each tells its own host.
  queue: {
    async put(world, what, text) {
      const { base, revision } = await shop(world),
        path = what === "unreadable" ? "broken" : what;
      await world.call("edit_base", {
        ...{ base, revision, says: "Tell them" },
        edits: [
          {
            ...{ edit: "addWorkflow", table: "Teas", name: "Tell", when: "added" },
            steps: [
              {
                ...{ kind: "send", url: `http://${hostOf(what)}/${path}` },
                body: '"{Name}"',
              },
            ],
          },
          { edit: "addRecords", table: "Teas", records: [{ values: { Name: text } }] },
        ],
      });
    },
    isDone: async (_, text) => heard.includes(JSON.stringify(text)),
  },
  released: async (url) => (await openStore({ url })).close(),
};
const lists = [
  ["bases and their records", reading],
  ["edits", changing],
  ["what comes into a base", arriving],
  ["what is beside a base", settling],
  ["what goes on by itself", working],
  ["links to views", links],
] as const;
describe.for(lists.map(([name, actions], at) => ({ name, actions, at })))(
  "$name",
  { concurrent: true },
  ({ actions, at }) => {
    const others = { ...reading, ...changing, ...arriving, ...settling, ...working, ...links },
      tried = Object.fromEntries(
        Object.entries(others).map(([name, example]) => [
          name,
          name in actions ? example : "It is in another list here.",
        ]),
      );
    for (const { name, options, run } of failureTests(
      { ...about, actions: tried as Tried["actions"] },
      at,
    ))
      test(name, options, run);
  },
);
