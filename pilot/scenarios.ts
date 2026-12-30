import { panelEdit, editText, picker, sitePreview } from "./editor.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { z } from "zod";
import type { Browser } from "../../agent-access-sdk/packages/core/test/support.ts";
interface Scenario {
  a: string;
  b: string;
  c: string;
  endpoint: string;
  alice: Browser;
  bobId: string;
  org: string;
  office: string;
  sites: string;
  enableSites(): Promise<void>;
  setSites(state: "disabled" | "enabled"): void;
  refresh(): Promise<string>;
  revoke(): Promise<void>;
}
const receipt = z.object({ id: z.string() });
const workbook = z.object({
  cells: z.array(z.array(z.object({ value: z.unknown() }).nullish())),
});
const value = (file: unknown, row: number, col: number) =>
  workbook.parse(file).cells[row - 1][col - 1]?.value;
const items = z.object({ items: z.array(receipt) });
const openable = z.object({
  items: z.array(
    z.object({
      title: z.string(),
      open: z.object({
        tool: z.string(),
        arguments: z.record(z.string(), z.unknown()),
      }),
    }),
  ),
});
export async function exercise({
  a,
  b,
  c,
  endpoint,
  enableSites,
  setSites,
  refresh,
  revoke,
  alice,
  bobId,
  org,
  office,
  sites,
}: Scenario) {
  const sessions: Client[] = [];
  async function connect(token: string) {
    const client = new Client({ name: "pilot", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(endpoint), {
        requestInit: { headers: { authorization: "Bearer " + token } },
      }),
    );
    sessions.push(client);
    const raw = (name: string, args = {}) =>
      client.callTool({ name, arguments: args });
    async function call(name: string, args = {}) {
      const r = await raw(name, args);
      if (r.isError || !r.structuredContent)
        throw Error(name + " " + JSON.stringify(r.content).slice(0, 450));
      return z.record(z.string(), z.unknown()).parse(r.structuredContent);
    }
    const changeId = () => "g1-" + randomUUID();
    const create = async (type: string, title: string) =>
      receipt.parse(
        await call("office_create", { type, title, changeId: changeId() }),
      ).id;
    const read = (id: string, what = "content", place?: string) =>
      call("office_fetch", { id, what, place });
    const change = (
      id: string,
      seen: Record<string, unknown>,
      edits: object[],
    ) => ({
      id,
      baseRevision: seen.revision,
      request: seen.request,
      seen: [seen.seen],
      changeId: changeId(),
      edits,
    });
    const edit = async (id: string, edits: object[]) =>
      call("office_edit", change(id, await read(id), edits));
    return { client, raw, call, create, read, change, edit };
  }
  try {
    const first = await connect(a),
      colleague = await connect(c);
    let second = await connect(b);
    const tools = (await first.client.listTools()).tools;
    assert.ok(tools.some((t) => t.name === "office_open"));
    assert.ok(!tools.some((t) => t.name.startsWith("sites_")));
    const sheet = await first.create("spreadsheet", "Quarterly revenue");
    const set = (at: string, value: number) => [
      { edit: "setCells", at, values: [[value]] },
    ];
    await first.edit(sheet, [
      {
        edit: "setCells",
        at: "A1",
        values: [
          ["Revenue", 120],
          ["Costs", 50],
          ["Profit", "=B1-B2"],
        ],
      },
    ]);
    assert.equal(value(await second.read(sheet), 3, 2), 70);
    const home = await second.call("kit_home");
    assert.ok(items.parse(home).items.some((item) => item.id === sheet));
    await panelEdit(first.client, sheet, async () => {
      assert.equal(value(await second.read(sheet), 1, 2), 150);
      const input = second.change(
        sheet,
        await second.read(sheet),
        set("B2", 55),
      );
      const saved = await second.call("office_edit", input);
      assert.equal(
        (await second.call("office_edit", input)).revision,
        saved.revision,
      );
    });
    console.log(
      "Actual embedded Office editor saved B1 and received B2 from a second client",
    );
    await second.client.close();
    second = await connect(await refresh());
    assert.equal(value(await second.read(sheet), 3, 2), 95);
    console.log("Gateway restart and refresh passed");
    const latest = await first.read(sheet);
    assert.equal(value(latest, 2, 2), 55);
    console.log("Idempotent edit and reopen passed");
    const doc = await first.create("document", "Analysis");
    await second.edit(doc, [
      {
        edit: "insertBlocks",
        where: "end",
        blocks: [{ paragraph: "Profit rose to " + value(latest, 3, 2) }],
      },
    ]);
    const deck = await second.create("deck", "Board update");
    await second.edit(deck, [
      {
        edit: "addSlide",
        layout: "Title and Content",
        where: "end",
        title: "Profit " + value(latest, 3, 2),
      },
    ]);
    for (const id of [sheet, doc, deck]) {
      assert.ok(
        z.array(z.unknown()).parse((await first.read(id, "history")).changes)
          .length > 0,
      );
      await first.call("office_open", { id });
    }
    assert.match(JSON.stringify(await first.read(deck)), /Profit 95/);
    assert.match(JSON.stringify(await first.read(doc)), /Profit rose to 95/);
    await editText(
      first.client,
      doc,
      "Profit rose to 95",
      "Profit rose to 95 this quarter",
    );
    await editText(first.client, deck, "Profit 95", "Net profit 95");
    assert.match(JSON.stringify(await second.read(doc)), /95 this quarter/);
    assert.match(JSON.stringify(await second.read(deck)), /Net profit 95/);
    await picker(first.client, sheet);
    console.log("Manual edits in all three formats, picker and history passed");
    const start = await fetch(office + "/access/signin", {
      redirect: "manual",
    });
    const code = await alice.send(start.headers.get("location")!);
    const cookie = (r: Response) =>
      r.headers
        .getSetCookie()
        .map((v) => v.split(";")[0])
        .join("; ");
    const login = await fetch(code.headers.get("location")!, {
      redirect: "manual",
      headers: { cookie: cookie(start) },
    });
    assert.ok(
      [302, 303].includes(login.status),
      "office sign-in " + login.status,
    );
    const role = async (role: string) => {
      const r = await fetch(office + "/v1/sharing/" + sheet, {
        method: "POST",
        headers: {
          origin: office,
          cookie: cookie(login),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          principal: "member:" + org + ":" + bobId,
          role,
        }),
      });
      assert.ok(
        r.ok,
        "share " + r.status + " " + (await r.text()).slice(0, 120),
      );
    };
    assert.ok(
      (await colleague.raw("office_fetch", { id: sheet, what: "content" }))
        .isError,
    );
    await role("editor");
    const [left, right] = await Promise.all([
      first.read(sheet, "content", "Sheet1!C1"),
      colleague.read(sheet, "content", "Sheet1!D1"),
    ]);
    await Promise.all([
      first.call("office_edit", first.change(sheet, left, set("C1", 123))),
      colleague.call(
        "office_edit",
        colleague.change(sheet, right, set("D1", 456)),
      ),
    ]);
    const concurrent = await second.read(sheet);
    assert.equal(value(concurrent, 1, 3), 123);
    assert.equal(value(concurrent, 1, 4), 456);
    console.log("Simultaneous independent edits preserved");
    const stale = await colleague.read(sheet);
    await first.edit(sheet, set("B1", 160));
    const rejected = await colleague.raw(
      "office_edit",
      colleague.change(sheet, stale, set("B1", 170)),
    );
    assert.ok(rejected.isError, "conflicting write should fail");
    assert.equal(value(await colleague.read(sheet), 1, 2), 160);
    await colleague.edit(sheet, set("B1", 170));
    const allowed = await colleague.read(sheet);
    await role("viewer");
    assert.ok(
      (
        await colleague.raw(
          "office_edit",
          colleague.change(sheet, allowed, set("B1", 180)),
        )
      ).isError,
    );
    assert.equal(value(await second.read(sheet), 1, 2), 170);
    console.log(
      "Second person blocked before sharing, stale edit refused, resolved and downgraded",
    );
    await enableSites();
    assert.ok(
      !(await colleague.client.listTools()).tools.some((t) =>
        t.name.startsWith("sites_"),
      ),
    );
    assert.ok(
      (await first.client.listTools()).tools.some(
        (t) => t.name === "sites_create_site",
      ),
    );
    const site = receipt.parse(
      await first.call("sites_create_site", {
        name: "Investor day",
        files: [{ path: "index.html", content: "<h1>Investor day</h1>" }],
      }),
    );
    const draft = await second.call("sites_get_site", { site: site.id });
    assert.equal(draft.id, site.id);
    const change = {
      site: site.id,
      base_version: draft.draft_version,
      message: "Update the heading",
      changes: [
        {
          path: "index.html",
          edits: [{ old_text: "Investor day", new_text: "Investor update" }],
        },
      ],
    };
    await second.call("sites_edit_files", change);
    assert.ok(
      (
        await first.raw("sites_edit_files", {
          ...change,
          message: "Try stale edit",
        })
      ).isError,
    );
    await sitePreview(first.client, site.id);
    const publication = {
      site: site.id,
      version: 2,
      expected_draft: 2,
      expected_live: null,
    };
    assert.ok((await second.raw("sites_publish_site", publication)).isError);
    assert.ok(
      (
        await first.raw("sites_publish_site", {
          ...publication,
          expected_draft: 1,
        })
      ).isError,
    );
    assert.ok((await first.raw("sites_publish_site", publication)).isError);
    const signIn = await fetch(sites + "/access/signin", {
      redirect: "manual",
    });
    const auth = await alice.send(signIn.headers.get("location")!);
    const session = await fetch(auth.headers.get("location")!, {
      redirect: "manual",
      headers: { cookie: cookie(signIn) },
    });
    assert.ok([302, 303].includes(session.status));
    const review = await fetch(sites + "/sites/" + site.id, {
      method: "POST",
      redirect: "manual",
      headers: { origin: sites, cookie: cookie(session) },
      body: new URLSearchParams({
        do: "approve-agent",
        version: "2",
        live: "0",
        address: z.string().parse(draft.url),
      }),
    });
    assert.equal(review.status, 303, "Human review of version 2");
    assert.match(review.headers.get("location") ?? "", /done=approved/);
    assert.equal(
      (await first.call("sites_publish_site", publication)).version,
      2,
    );
    assert.ok((await first.raw("sites_publish_site", publication)).isError);
    console.log(
      "Site created, edited in another client, stale edit rejected and embedded preview updated",
    );
    assert.equal(value(await first.read(sheet), 2, 2), 55);
    assert.ok(
      items
        .parse(await second.call("kit_home"))
        .items.some((item) => item.id === site.id),
    );
    // What a product says about opening its work has to be true.
    const { items: work } = openable.parse(await second.call("kit_home"));
    assert.ok(work.some(({ open }) => open.tool === "office_open"));
    for (const { title, open } of work)
      assert.ok(!(await second.raw(open.tool, open.arguments)).isError, title);
    setSites("disabled");
    assert.ok(
      !(await first.client.listTools()).tools.some((t) =>
        t.name.startsWith("sites_"),
      ),
    );
    assert.equal(value(await second.read(sheet), 2, 2), 55);
    setSites("enabled");
    assert.equal(
      (await first.call("sites_get_site", { site: site.id })).id,
      site.id,
    );
    console.log(
      "Sites enabled, disabled and re-enabled with original connections",
    );
    await revoke();
    await assert.rejects(first.client.listTools());
    assert.equal(value(await second.read(sheet), 2, 2), 55);
    console.log("Independent revocation passed");
  } finally {
    await Promise.all(sessions.map((c) => c.close()));
  }
}
