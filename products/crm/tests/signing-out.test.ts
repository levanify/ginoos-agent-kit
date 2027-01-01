/** Signing out ends with a page, whatever the server does. */
import assert from "node:assert/strict";
import { test } from "node:test";

const stored = { getItem: () => null, removeItem() {}, setItem() {} };
const went: string[] = [];
Object.assign(globalThis, {
  location: { hash: "", assign: (to: string) => went.push(to) },
  sessionStorage: stored,
});
const { signOut } = await import("../app/browser.ts");

const faults: Record<string, (signal: AbortSignal) => Promise<never>> = {
  "never answers": (signal) =>
    new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    }),
  "cannot be reached": () => Promise.reject(new TypeError("fetch failed")),
};
for (const [name, fault] of Object.entries(faults))
  test(
    `a server that ${name} does not keep the page as it is`,
    {
      timeout: 3000,
    },
    async (t) => {
      const real = AbortSignal.timeout.bind(AbortSignal);
      // A thousand times as fast. The timer of a signal alone does not keep Node alive.
      t.mock.method(AbortSignal, "timeout", (ms: number) => real(ms / 1000));
      const alive = setInterval(() => {}, 1000);
      t.after(() => clearInterval(alive));
      t.mock.method(globalThis, "fetch", (_: string, init: RequestInit) =>
        fault(init.signal ?? new AbortController().signal),
      );
      went.length = 0;
      await signOut();
      assert.deepEqual(went, ["/"]);
    },
  );
