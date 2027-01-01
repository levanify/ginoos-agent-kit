// Runs before each file of tests.
import { afterEach, vi } from "vitest";

// Or the clock of one test stands still in the next.
afterEach(() => {
  vi.useRealTimers();
});
