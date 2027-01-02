/** For Vitest: `tests` of `@miso-agent-stack/testing/vitest` runs it before each file. */
import { afterAll, afterEach, inject, vi } from "vitest";
import { guard } from "./guard.ts";

// Or the clock of one test stands still in the next.
afterEach(() => {
  vi.useRealTimers();
});
guard({ afterEach, afterAll }, inject("surroundings"));
