import { setTimeout as pause } from "node:timers/promises";

export interface Until {
  /** What should have happened, for the message. */
  readonly what?: string;
  /** Milliseconds. Only a test that fails takes this long. */
  readonly within?: number;
}
/**
 * Looks again and again until there is something, and gives it: `await until(() => page.find("Saved"))`. So a test waits
 * for what has to happen, and not for a time. An error counts as "not yet".
 */
export async function until<T>(
  look: () => T | Promise<T>,
  { what, within = 10_000 }: Until = {},
): Promise<Exclude<T, false | null | undefined | 0 | "">> {
  const end = performance.now() + within;
  let why: unknown;
  for (;;) {
    try {
      const found = await look();
      if (found) return found as Exclude<T, false | null | undefined | 0 | "">;
      why = undefined;
    } catch (error) {
      why = error;
    }
    if (performance.now() > end)
      throw new Error(`It did not happen within ${within} ms: ${what ?? String(look)}`, {
        cause: why,
      });
    await pause(10);
  }
}
