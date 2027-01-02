import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, mcpRequest } from "../src/failures/answer.ts";
import { listening } from "../src/index.ts";

/** What servers say when they refuse the call of a tool. */
const refusals = {
  "in the text": { content: [{ type: "text", text: "Refused (not_found): No such note." }] },
  "beside the text": {
    content: [{ type: "text", text: "No such fact here." }],
    structuredContent: { version: 1, refused: "not_found" },
  },
  "in an error beside the text": {
    content: [{ type: "text", text: "not_found: No such file here." }],
    structuredContent: { error: { refused: "not_found", message: "No such file here." } },
  },
};
for (const [where, said] of Object.entries(refusals))
  test(`reads the code of a refusal ${where}`, async (t) => {
    const origin = await listening(t, () =>
      Response.json({ jsonrpc: "2.0", id: 1, result: { ...said, isError: true } }),
    );
    const { ok, code } = await asked(mcpRequest(origin, "tools/call", { name: "read" }), {});
    assert.deepEqual({ ok, code }, { ok: false, code: "not_found" });
  });
