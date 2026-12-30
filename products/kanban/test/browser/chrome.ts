import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { type Browser, chromium, type Page } from "@playwright/test";

/** Playwright's own browser, or the one that `CHROMIUM` names. */
export async function chrome(t: TestContext) {
  const browser = await chromium.launch({
    args: ["--no-sandbox"],
    ...(process.env.CHROMIUM && { executablePath: process.env.CHROMIUM }),
  });
  t.after(() => browser.close());
  return browser;
}
/** A page that fails the test when a script in it fails. */
export async function newPage(t: TestContext, browser: Browser): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  page.setDefaultTimeout(10_000);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  t.after(() => assert.deepEqual(problems, []));
  return page;
}
