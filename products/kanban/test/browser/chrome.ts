import assert from "node:assert/strict";
import { atEnd } from "@miso-agent-stack/testing";
import { type Browser, chromium, type Page } from "@playwright/test";
import type { TestContext } from "vitest";

/** Playwright's own browser, or the one that `CHROMIUM` names. */
export const launched = () =>
  chromium.launch({
    args: ["--no-sandbox"],
    ...(process.env.CHROMIUM && { executablePath: process.env.CHROMIUM }),
  });
/** For one test. */
export async function chrome(t: TestContext) {
  const browser = await launched();
  atEnd(t, () => browser.close());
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
  atEnd(t, () => assert.deepEqual(problems, []));
  return page;
}
