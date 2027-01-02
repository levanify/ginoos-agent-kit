// What both SDKs ask for, and what they say of a bad answer. A program may empty its form right after a call.

import assert from "node:assert/strict";
import { Effect } from "effect";
import { test } from "vitest";
import { createMail as effectMail } from "../src/client.ts";
import { createMail } from "../src/sdk.ts";
import { input, must, origin } from "./helpers.ts";

/** Notes what `fetch` is given. */
function noted() {
  const asked: unknown[] = [];
  const fetch = (_: string | URL | Request, init?: RequestInit) => {
    asked.push(JSON.parse(String(init?.body)));
    return Promise.resolve(Response.json({}));
  };
  return { asked, options: { baseUrl: origin, fetch } };
}

test("a draft is saved as it was at the call, whatever becomes of the form later", async () => {
  const { asked, options } = noted();
  const given = { ...input, to: [...input.to] };
  const saving = createMail(options).account("a").drafts.save(given);
  given.to.length = 0;
  given.subject = "";
  await saving;
  assert.deepEqual(asked, [input]);
});

test("an effect asks when it runs, with what its input is then", async () => {
  const { asked, options } = noted();
  const draft = { ...input };
  const save = effectMail(options).account("a").drafts.save(draft);
  assert.equal(asked.length, 0);
  draft.subject = "Later";
  await Effect.runPromise(save);
  assert.deepEqual(must(asked[0]), { ...input, subject: "Later" });
});

test("an answer that is not from Agent Mail says so, and has no code", async () => {
  const proxy = [
    null,
    "Bad gateway",
    { error: "Bad gateway" },
    { code: 502, message: "Bad gateway" },
  ];
  for (const answer of proxy) {
    const fetch = async () => Response.json(answer, { status: 502 });
    await assert.rejects(createMail({ baseUrl: origin, fetch }).overview(), {
      name: "Error",
      message: "The answer is not from Agent Mail.",
      code: "",
      status: 502,
    });
  }
  const fetch = async () =>
    Response.json({ code: "missing", message: "Not found." }, { status: 404 });
  await assert.rejects(createMail({ baseUrl: origin, fetch }).overview(), {
    message: "Not found.",
    code: "missing",
    status: 404,
  });
});
