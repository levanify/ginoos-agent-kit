/** Every kind of call against every way that a product can answer, compared with a few lines that say what is right. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { KitTool } from "@miso-agent-stack/product";
import { kit, product, reply, text, tool } from "./support.ts";

const SCOPES = ["read", "write", "publish"] as const;
const GRANTS = [["read"], ["read", "write"], ["read", "write", "publish"]] as const;
/** How the product answers, and what that says about whether the call was done. */
const ANSWERS = {
  done: { says: "ok", answer: () => reply(text("Done")) },
  "said no": { says: "refused", answer: () => reply({ ...text("invalid: no"), isError: true }) },
  "does not know": {
    says: "unconfirmed",
    answer: () => reply({ ...text("Hm"), isError: true, _meta: { kit: { unconfirmed: true } } }),
  },
  "lost access": { says: "denied", answer: () => new Response(null, { status: 401 }) },
  "broke down": { says: "unconfirmed", answer: () => new Response("oops", { status: 500 }) },
  "sent nonsense": { says: "unconfirmed", answer: () => new Response("{", { status: 200 }) },
} as const;

test("Whatever is asked and answered, nothing is sent without permission and no doubt is hidden", async (t) => {
  let sent = 0;
  let answer: () => Response = ANSWERS.done.answer;
  let granted: readonly string[] = [];
  const tools = SCOPES.map((scope) => {
    const made = tool(scope, { scope } satisfies Partial<KitTool>);
    return { ...made, annotations: { readOnlyHint: scope === "read" } };
  });
  const { call, reported } = await kit(
    t,
    {
      notes: product(tools, () => {
        sent++;
        return answer();
      }),
    },
    { grant: () => ({ scopes: [...granted] }) },
  );
  let cases = 0;
  for (const scope of SCOPES)
    for (const grant of GRANTS)
      for (const [name, { says, answer: given }] of Object.entries(ANSWERS)) {
        const about = `${scope} with ${grant.join("+")} when the product ${name}`;
        const before = { sent, reported: (await reported()).length };
        granted = grant;
        answer = given;
        const { result, error } = await call(`notes_${scope}`);
        const allowed = (grant as readonly string[]).includes(scope);
        assert.equal(sent - before.sent, allowed ? 1 : 0, `sent once or never: ${about}`);
        // A read that got no answer changed nothing, so there is no doubt about it.
        const isDoubt = says === "unconfirmed" && scope !== "read";
        const expected = !allowed
          ? "denied"
          : says === "unconfirmed" && !isDoubt && name !== "does not know"
            ? "failed"
            : says;
        const [record, ...more] = (await reported()).slice(before.reported);
        assert.deepEqual(more, [], `reported once: ${about}`);
        assert.equal(record?.outcome, expected, about);
        assert.equal(record?.action, scope, about);
        assert.equal(!error && !result.isError, expected === "ok", `success is only ok: ${about}`);
        if (allowed && isDoubt) {
          assert.equal(result._meta.kit.unconfirmed, true, `the doubt is marked: ${about}`);
          assert.doesNotMatch(result.content[0].text, /did nothing/, about);
        }
        cases++;
      }
  assert.equal(cases, 54);
});
