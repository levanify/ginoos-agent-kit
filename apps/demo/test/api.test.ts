import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { api } from "../web/api.ts";

const answers = (response: Response) => vi.stubGlobal("fetch", async () => response);

test("the page says what the server refused", async () => {
  answers(Response.json({ error: { message: "Allow Miso Agent Stack first." } }, { status: 403 }));
  await assert.rejects(api("/story/tables", "POST"), { message: "Allow Miso Agent Stack first." });
});

test("an error page of something between the page and the server is told by its status", async () => {
  answers(new Response("<h1>Bad gateway</h1>", { status: 502 }));
  await assert.rejects(api("/me"), { message: "The server answered 502." });
});
