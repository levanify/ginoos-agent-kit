// Run the panel in an isolated iframe with an MCP Apps postMessage host.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readPeople } from "@agent-access/client";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { chromium } from "playwright";
import { createVideo, peopleOf } from "../src/server.ts";

const origin = "http://localhost:4800";
const people = readPeople({ OWNER_KEY: randomUUID() }, peopleOf(origin));
const { key } = await people.connecting(await people.identity("me"));
const { app, close } = createVideo({ origin, people, database: ":memory:" });
const client = new Client({ name: "panel-test", version: "1" });
await client.connect(
  new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    fetch: async (url, init) => app.request(url.toString(), init),
    requestInit: { headers: { authorization: "Bearer " + key } },
  }),
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  headless: true,
});
try {
  const call = (name, args) => client.callTool({ name, arguments: args });
  const data = (r) => JSON.parse(r.content[0].text);
  const v = data(
    await call("create_video", {
      title: "Story review",
      scenes: [
        { text: "The opening", seconds: 4 },
        { text: "The end", seconds: 2 },
      ],
    }),
  );
  const opened = await call("open_video", { video: v.id });
  const tool = (await client.listTools()).tools.find((t) => t.name === "open_video");
  const resource = await client.readResource({ uri: tool._meta.ui.resourceUri });
  const page = await browser.newPage({ viewport: { width: 460, height: 800 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.exposeFunction("invoke", (args) => call(args.name, args.arguments));
  await page.route("https://host.test/", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("https://host.test/");
  await page.setContent(
    '<style>body{margin:0;background:#14151b}iframe{width:100%;height:790px;border:0}</style><iframe sandbox="allow-scripts"></iframe>',
  );
  await page.evaluate(
    ({ html, opened }) => {
      const frame = document.querySelector("iframe");
      const send = (msg) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...msg }, "*");
      window.onmessage = async (e) => {
        if (e.source !== frame.contentWindow) return;
        const { id, method, params } = e.data;
        if (method === "ui/initialize")
          send({ id, result: { protocolVersion: "2026-01-26", hostCapabilities: { serverTools: {} } } });
        if (method === "ui/notifications/initialized")
          send({ method: "ui/notifications/tool-result", params: opened });
        if (method === "tools/call") send({ id, result: await window.invoke(params) });
      };
      frame.srcdoc = html;
    },
    { html: resource.contents[0].text, opened },
  );
  const frame = page.frameLocator("iframe");
  await frame.getByText("Story review").waitFor();
  await frame.locator("#caption").fill("Light in motion");
  await frame.getByText("Apply").click();
  await frame.getByText("r2", { exact: true }).waitFor();
  await frame.locator("#message").fill("Shorten the pause here.");
  await frame.getByText("Post").click();
  await frame.getByText(/Shorten the pause here/).waitFor();
  const saved = data(await call("open_video", { video: v.id }));
  assert.equal(saved.project.scenes[0].text, "Light in motion");
  assert.equal(saved.comments.length, 1);
  if (process.env.ARTIFACTS) await page.screenshot({ path: process.env.ARTIFACTS + "/panel.png" });
  assert.deepEqual(errors, []);
  console.log("Embedded panel initialized, applied an edit and posted a comment over MCP.");
} finally {
  await browser.close();
  await client.close();
  close();
}
