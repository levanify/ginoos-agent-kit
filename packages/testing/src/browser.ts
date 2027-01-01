/** A browser for tests, with Playwright. */
import { type Browser, type BrowserContextOptions, chromium, type Page } from "playwright";
import { atEnd, type Ending } from "./ending.ts";

/** Nothing outside this computer has an address, and that holds for what the browser does by itself too. */
const NO_INTERNET = [
  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1, EXCLUDE ::1",
  "--no-proxy-server",
];
/** On a Mac it would ask for the keychain of the person who runs the tests. */
const NO_KEYCHAIN = ["--use-mock-keychain", "--password-store=basic"];

/** The browser at `CHROMIUM`, or the one that Playwright installs. It closes after the test. */
export async function openBrowser(t: Ending): Promise<Browser> {
  const { CHROMIUM } = process.env;
  const browser = await chromium.launch({
    args: [...NO_INTERNET, ...NO_KEYCHAIN],
    ...(CHROMIUM && { executablePath: CHROMIUM }),
  });
  atEnd(t, () => browser.close());
  return browser;
}

export interface TabOptions extends BrowserContextOptions {
  /** One that is open already, for a second tab. */
  readonly browser?: Browser;
  /** Milliseconds for each wait. */
  readonly longest?: number;
}
/**
 * A tab with cookies of its own. A mistake in a script of the page fails the test, and so does a request to the
 * internet. What `page.route` answers never goes there.
 */
export async function openTab(t: Ending, options: TabOptions = {}): Promise<Page> {
  const { browser = await openBrowser(t), longest = 8000, ...context } = options;
  const tab = await browser.newPage(context);
  tab.setDefaultTimeout(longest);
  const wrong: string[] = [];
  tab.on("pageerror", ({ message }) => wrong.push(message));
  tab.on("requestfailed", (request) => {
    if (request.failure()?.errorText.includes("ERR_NAME_NOT_RESOLVED"))
      wrong.push(`It asked for ${request.url()}, and tests have no internet.`);
  });
  atEnd(t, () => {
    if (wrong.length) throw new Error(`The page had mistakes:\n${wrong.join("\n")}`);
  });
  return tab;
}
