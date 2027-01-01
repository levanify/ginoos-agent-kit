/** An open page goes on looking for what others changed, whatever one look ends with. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Route } from "@playwright/test";
import { board } from "./board.ts";
import { chrome } from "./chrome.ts";

const LOOK = "**/api/workspace";
/** What a look can end with, and what the page then says. */
const faults: Record<string, [(route: Route) => Promise<void>, RegExp]> = {
  "never answers": [() => new Promise(() => {}), /did not answer/],
  "breaks the connection": [(route) => route.abort(), /Failed to fetch/],
  "has an error that nobody expected": [
    (route) => route.fulfill({ status: 200, body: "<html>" }),
    /JSON/,
  ],
  "has no database for a moment": [
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: "unavailable", message: "The database is away." },
      }),
    /database is away/,
  ],
};

for (const [name, [fault, said]] of Object.entries(faults))
  test(`a server that ${name} is asked again, by one request at a time`, async (t) => {
    const b = await board(t, await chrome(t));
    const page = await b.as(b.ana, async (fresh) => {
      await fresh.clock.install();
    });
    let asked = 0;
    await page.route(LOOK, (route) => {
      asked++;
      return fault(route);
    });
    await page.clock.runFor(16_000);
    await page.clock.runFor(40_000);
    if (name === "never answers") assert.equal(asked, 1);
    // What the page says goes away after some seconds of its clock, so it is looked for after each one.
    const words = page
      .locator("#toast")
      .filter({ hasText: said, visible: true });
    for (let second = 0; second < 60 && !(await words.count()); second++)
      await page.clock.runFor(1_000);
    assert.equal(await words.count(), 1);
    await page.unroute(LOOK);
    await b.forBen.commit({
      project: "BETA",
      edits: [{ type: "update", task: "BETA-1", fields: { title: "Bens" } }],
    });
    await page.clock.runFor(16_000);
    await page.locator("#content").getByText("Bens", { exact: true }).waitFor();
  });
