/** What the browser tests do with the page. */
import { atEnd } from "@miso-agent-stack/testing";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import type { TestContext } from "vitest";

export async function launch(t: TestContext) {
  const { CHROMIUM } = process.env;
  const browser = await chromium.launch(CHROMIUM ? { executablePath: CHROMIUM } : {});
  atEnd(t, () => browser.close());
  return browser;
}
/** Signs somebody in, as another tab of the same browser would. */
export async function signIn(context: BrowserContext, url: string, cookie: string) {
  const [name = "", ...value] = (cookie.split(";")[0] ?? "").split("=");
  await context.addCookies([{ name, value: value.join("="), url }]);
}

/** Opens a page, with the errors of its scripts. */
export async function visit(browser: Browser, url: string, cookie?: string) {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 920 },
  });
  if (cookie) await signIn(context, url, cookie);
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  return { page, errors };
}
export async function add(page: Page, kind: string) {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.locator(".dropdown").getByText(kind, { exact: true }).click();
}
export async function save(page: Page, kind: string) {
  await page.getByText(`Save ${kind}`, { exact: true }).click();
  await page.locator("dialog").waitFor({ state: "detached" });
}
export async function find(page: Page, name: string) {
  await page.getByPlaceholder("Search your workspace").fill(name);
  await page.locator("article").getByText(name).first().click();
}
export const edit = (page: Page) => page.getByText("Edit", { exact: true }).click();

/** Somebody comes back to the page, and it asks for news. */
export const comeBack = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("focus")));
