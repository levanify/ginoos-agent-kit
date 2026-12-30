import assert from "node:assert/strict";
import test from "node:test";
import { create, project, setup } from "../support.ts";
import { chrome, newPage } from "./chrome.ts";

/**
 * The panel runs inside a client, which passes its tool calls on. Agent Kit puts the name of the
 * product before a tool, so the panel must too. Everybody else gets the plain names.
 */
for (const delegated of [true, false])
  test(`the panel moves a task ${delegated ? "through Kit" : "by itself"}`, async (t) => {
    const { agent } = setup(t);
    const { rpc, call } = agent(["read", "write"], { delegated });
    await call("commit", {
      ...create(null),
      expectedRevision: 0,
      requestId: "start",
    });
    const { uri } = (await rpc("resources/list")).resources[0];
    const { contents } = await rpc("resources/read", { uri });
    const page = await newPage(t, await chrome(t));
    const names: string[] = [];
    const prefix = delegated ? "kanban_" : "";
    await page.exposeFunction("callTool", (name: string, args: object) => {
      names.push(name);
      assert(name.startsWith(prefix));
      return call(name.slice(prefix.length), args);
    });
    // A client is a secure page, which `crypto.randomUUID` needs.
    const client = "https://client.test/";
    await page.route(client, (route) =>
      route.fulfill({ contentType: "text/html", body: "<iframe></iframe>" }),
    );
    await page.goto(client);
    await page.evaluate(
      ({ html, opened }) => {
        const frame = document.querySelector("iframe");
        if (!frame) throw Error("No frame");
        const client = window as unknown as {
          callTool: (name: string, args: object) => Promise<object>;
        };
        window.addEventListener("message", async ({ data, source }) => {
          const send = (message: object) =>
            frame.contentWindow?.postMessage(
              { jsonrpc: "2.0", ...message },
              "*",
            );
          if (source !== frame.contentWindow) return;
          if (data.method === "ui/initialize")
            send({ id: data.id, result: {} });
          if (data.method === "ui/notifications/initialized")
            send({ method: "ui/notifications/tool-result", params: opened });
          if (data.method === "tools/call") {
            const { name, arguments: args } = data.params;
            send({ id: data.id, result: await client.callTool(name, args) });
          }
        });
        frame.srcdoc = html;
      },
      { html: contents[0].text, opened: await call("project", { project }) },
    );
    const panel = page.frameLocator("iframe");
    await panel.getByLabel("Move WEB-1").selectOption("doing");
    await panel.getByText("In progress · 1").waitFor();
    assert.deepEqual(names, [prefix + "commit", prefix + "project"]);
    const { structuredContent } = await call("task", {
      project,
      task: "WEB-1",
    });
    assert.equal(structuredContent.task.column, "doing");
  });
