/** The reranker as people get it: this fetches 70 to 140 MB and the runtime. CI does so at night, on Linux. */
import { must } from "@miso-agent-stack/testing";
import { expect, it, vi } from "vitest";
import { rerankers } from "../reranker.js";

const { reranker } = rerankers();
it("finds the passage that answers, and gives up when it runs out of time", async () => {
  const said: string[] = [];
  const log = (m: string) => {
    said.push(m);
  };
  const made = await reranker(log, 60_000);
  await vi.waitFor(
    () => {
      if (!made.isReady()) throw new Error(said.join("\n"));
    },
    { timeout: 540_000, interval: 500 },
  );
  const scores = await made.score("Which hotel did I pick in Lisbon?", [
    "User: The weather was nice today",
    "User: I booked the Alfama guesthouse for our Lisbon stay",
    "User: Fix the failing test in parser.ts",
  ]);
  expect(scores).toHaveLength(3);
  expect(must(scores)[1]).toBeGreaterThan(
    Math.max(must(must(scores)[0]), must(must(scores)[2])) + 5,
  );

  // Everything else goes on meanwhile.
  let longest = 0;
  let last = performance.now();
  const beat = setInterval(() => {
    // oxlint-disable-next-line kit/no-real-clock -- this is about how long everybody else waits for the real model
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 10);
  expect(
    await made.score(
      "Which hotel?",
      Array.from({ length: 24 }, () => "a longer passage about hotels ".repeat(60)),
    ),
  ).toHaveLength(24);
  clearInterval(beat);
  expect(longest).toBeLessThan(500);

  const hurried = await reranker(log, -1);
  await vi.waitFor(
    () => {
      if (!hurried.isReady()) throw new Error(said.join("\n"));
    },
    { timeout: 60_000, interval: 200 },
  );
  expect(await hurried.score("q", ["p"])).toBeNull();
});
