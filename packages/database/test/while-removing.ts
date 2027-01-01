import type { TestContext } from "node:test";

/** Runs `work` once, before the bucket hears that it has to remove the first object. */
export function whileRemoving(t: TestContext, work: () => Promise<unknown>) {
  const send = fetch;
  let isFirst = true;
  t.mock.method(globalThis, "fetch", async (given: Request, init?: RequestInit) => {
    if (isFirst && given.method === "DELETE") {
      isFirst = false;
      await work();
    }
    return send(given, init);
  });
}
