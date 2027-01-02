/**
 * Shows a change at work, on a free port, with a shared note, made-up people and no secrets:
 *
 *   pnpm try                                               a server, with an address to sign in as each person
 *   pnpm try read_note --as viewer                         one call of an agent, as JSON
 *   pnpm try edit_note '{"revision":1,"title":"New"}'      the note is filled in
 *   pnpm try read_note --as viewer --picture panel.png     what a chat shows. Set CHROMIUM to your browser
 *   pnpm try --as viewer --picture page.png                what that person sees on the page
 *
 * `--as` is owner, editor, viewer or stranger, who is in another organization.
 */
import { parseArgs } from "node:util";
import { route } from "@miso-agent-stack/product/effect";
import { openTab } from "@miso-agent-stack/testing/browser";
import { Effect } from "effect";
import { pageOf } from "../src/product.ts";
import { listen, showTool } from "../tests/browser/support.ts";
import { must, setup } from "../tests/support.ts";

const text = { type: "string" } as const;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { as: text, picture: text },
});
const [name, given = "{}"] = positionals;
const { as = "owner", picture } = values;

const ends: (() => unknown)[] = [];
const t = { after: (work: () => unknown) => ends.push(work) };
/** Signs somebody in, and leads to the page. */
const signIn = route("GET", "/as/:role", ({ params }) => {
  const [, { cookie }] = must(Object.entries(who).find(([role]) => role === params.role));
  const headers = { "set-cookie": `${cookie}; Path=/; HttpOnly; SameSite=Lax`, location: page };
  return Effect.succeed(new Response(null, { status: 302, headers }));
});
const { origin, people, studio, other, alice, send, share, connect } = await setup(
  t,
  listen(t, [signIn]),
);

const who = {
  owner: alice,
  editor: people.person("Edda Editor", studio),
  viewer: people.person("Vic Viewer", studio),
  stranger: people.person("Sam Stranger", other),
};
const agents = Object.entries(who).map(([role, { id }]) => {
  return [role, people.allow(id, { organization: role === "stranger" ? other : studio })] as const;
});
const token = must(
  new Map<string, string>(agents).get(as),
  "--as owner, editor, viewer or stranger",
);
const content = {
  title: "Plan for the launch",
  body: "Ask three customers\nWrite the announcement",
};
const { id: note } = await (await send(must(agents[0])[1], "POST", "/v1/notes", content)).json();
for (const role of ["editor", "viewer"] as const) await share(note, who[role].in(studio), role);
const page = pageOf(origin, studio, note);

if (name) {
  const client = await connect(token);
  const { tools } = await client.listTools();
  const tool = tools.find((each) => each.name === name);
  if (!tool) throw Error(`Choose one of ${tools.map((each) => each.name).join(", ")}`);
  const args = {
    ...(tool.inputSchema.required?.includes("note") && { note }),
    ...JSON.parse(given),
  };
  if (picture) {
    const panel = await showTool(await openTab(t), client, name, args);
    await panel.locator("button, h1, h2").first().waitFor();
    await panel.locator("body").screenshot({ path: picture });
  } else console.log(JSON.stringify(await client.callTool({ name, arguments: args }), null, 2));
} else if (picture) {
  const tab = await openTab(t);
  await tab.setExtraHTTPHeaders({
    cookie: must(Object.entries(who).find(([role]) => role === as))[1].cookie,
  });
  await tab.goto(page, { waitUntil: "networkidle" });
  await tab.screenshot({ path: picture });
} else {
  for (const [role, key] of agents)
    console.log(`${role.padEnd(9)} ${origin}/as/${role}   agent key ${key}`);
  console.log(`MCP       ${origin}/mcp\nStop it with Ctrl+C. Nothing is kept.`);
}
if (name || picture) for (const end of ends) await end();
