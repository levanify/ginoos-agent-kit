import { vi } from "vitest";

/** A page waits up to five seconds before it tries again. Here each of its pauses takes a tenth of that. */
export function quickPauses(): void {
  const later = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (work: () => void, time = 0) =>
    later(work, time >= 100 && time <= 5_000 ? time / 10 : time),
  );
}
