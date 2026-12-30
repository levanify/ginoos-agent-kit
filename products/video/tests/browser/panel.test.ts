/** The compact editor in a sandboxed frame, with a page that speaks MCP Apps as a chat client does. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { bearer, must, options, setup } from "../support.ts";
import { openBrowser } from "./support.ts";

async function panel(t: TestContext, canWrite: boolean) {
  const { app, key, read, sdk } = setup(t);
  const project = await sdk.create({
    title: "Story review",
    scenes: [
      { text: "The opening", seconds: 4 },
      { text: "The end", seconds: 2 },
    ],
  });
  const client = new Client({ name: "panel-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(options.resource), {
      fetch: async (url, init) => app.request(url.toString(), init),
      requestInit: { headers: bearer(canWrite ? key : read) },
    }),
  );
  t.after(() => client.close());
  const opened = await client.callTool({ name: "open_video", arguments: { video: project.id } });
  const [resource] = (await client.listResources()).resources;
  const [content] = (await client.readResource({ uri: must(resource, "the panel").uri })).contents;
  assert.ok(content && "text" in content);

  const browser = await openBrowser(t);
  const page = await browser.newPage({ viewport: { width: 460, height: 800 } });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.exposeFunction("invoke", (call: { name: string; arguments: Record<string, unknown> }) =>
    client.callTool(call),
  );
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
      const invoke: unknown = Reflect.get(window, "invoke");
      if (!frame || typeof invoke !== "function") throw Error("The host page is not ready");
      const send = (message: object) => frame.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, "*");
      const answer = async ({ id, method, params }: { id?: number; method?: string; params?: object }) => {
        if (method === "ui/initialize")
          send({ id, result: { protocolVersion: "2026-01-26", hostCapabilities: { serverTools: {} } } });
        if (method === "ui/notifications/initialized")
          send({ method: "ui/notifications/tool-result", params: opened });
        if (method === "tools/call") send({ id, result: await invoke(params) });
      };
      window.addEventListener("message", (event) => {
        if (event.source === frame.contentWindow) void answer(event.data);
      });
      frame.srcdoc = html;
    },
    { html: content.text, opened },
  );
  const frame = page.frameLocator("iframe");
  await frame.getByText("Story review").waitFor();
  return { frame, page, sdk, id: project.id };
}

test("applies an edit and posts a comment", async (t) => {
  const { frame, page, sdk, id } = await panel(t, true);
  await frame.locator("#caption").fill("Light in motion");
  await frame.getByText("Apply").click();
  await frame.getByText("r2", { exact: true }).waitFor();
  await frame.locator("#message").fill("Shorten the pause here.");
  await frame.getByText("Post").click();
  await frame.getByText(/Shorten the pause here/).waitFor();
  await frame.locator("#next").click();
  await frame.getByText("r3", { exact: true }).waitFor();
  const { project, comments } = await sdk.open(id);
  assert.partialDeepStrictEqual(project.scenes, [
    { text: "The end" },
    { text: "Light in motion", seconds: 4 },
  ]);
  assert.equal(comments.length, 1);
  if (process.env.ARTIFACTS) await page.screenshot({ path: join(process.env.ARTIFACTS, "panel.png") });
});

test("offers nothing that a viewer may not do", async (t) => {
  const { frame } = await panel(t, false);
  for (const id of ["edit", "comment", "split", "render", "back", "next"])
    assert.equal(await frame.locator("#" + id).isVisible(), false, id);
});
