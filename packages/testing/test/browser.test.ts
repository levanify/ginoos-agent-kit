import assert from "node:assert/strict";
import { test } from "node:test";
import { openBrowser, openTab } from "../src/browser.ts";
import { listening } from "../src/index.ts";

/** What a test says at its end that opens a page with this script. */
async function opens(script: string, mocked = false) {
  const works: (() => unknown)[] = [];
  const t = { after: (work: () => unknown) => works.push(work) };
  const page = `<!doctype html><title>Notes</title><p>here</p><script>${script}</script>`;
  const origin = await listening(
    t,
    () => new Response(page, { headers: { "content-type": "text/html" } }),
  );
  const tab = await openTab(t, { browser: await openBrowser(t) });
  if (mocked)
    await tab.route("http://service.example/**", (route) => route.fulfill({ body: "ok" }));
  await tab.goto(origin.replace("127.0.0.1", "localhost"), { waitUntil: "networkidle" });
  assert.equal(await tab.textContent("p"), "here");
  for (const work of works) await work();
}
const reach = (to: string) => `fetch("${to}", { mode: "no-cors" }).catch(() => {});`;

test("a page of this computer opens, and one with a mistake or a way out fails the test", async () => {
  await opens("");
  await assert.rejects(opens("nothing.there()"), { message: /nothing is not defined/ });
  await assert.rejects(opens(reach("http://service.example/a")), {
    message: /It asked for http:\/\/service\.example\/a, and tests have no internet/,
  });
  await assert.rejects(opens(reach("http://203.0.113.9/a")), { message: /203\.0\.113\.9\/a/ });
  await opens(reach("http://service.example/a"), true);
});
