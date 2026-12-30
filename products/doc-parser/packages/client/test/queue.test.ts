import * as fc from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { docParser } from "../src/index.ts";
import { fastClock, file, inside, runs, settled } from "./stand-in.ts";

beforeEach(fastClock);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A file: when it comes, how long the service takes, and when its owner loses patience, if ever. */
const oneFile = fc.record({
  at: fc.nat(300),
  takes: fc.nat(2000),
  leavesAfter: fc.option(fc.integer({ min: 1, max: 1500 })),
});

it("has the limits that the README names, and sends away at once whoever finds the queue full", async () => {
  let atService = 0;
  const parser = docParser({
    url: "http://service",
    fetch: inside(() => {
      atService++;
      return new Promise(() => {});
    }),
  });
  await expect(parser.parse("a.pdf", new Uint8Array(200 * 2 ** 20 + 1))).rejects.toMatchObject({
    code: "unreadable",
  });
  const from = Date.now();
  const all = Promise.allSettled(Array.from({ length: 36 }, () => parser.parse("a.pdf", file)));
  const oneMore = await settled(parser.parse("b.pdf", file));
  expect(oneMore).toMatchObject({ status: "rejected", reason: { code: "unavailable" } });
  expect([atService, Date.now() - from]).toEqual([4, 0]);
  await settled(all);
  expect(Date.now() - from).toBe(3_600_000);
});

it("keeps its promises about the queue in every order of coming, finishing and leaving", async () => {
  const setup = fc.record({
    atOnce: fc.integer({ min: 1, max: 4 }),
    maxWaiting: fc.nat(4),
    files: fc.array(oneFile, { minLength: 1, maxLength: 14 }),
  });
  await fc.assert(
    fc.asyncProperty(setup, async ({ atOnce, maxWaiting, files }) => {
      const start = Date.now();
      const ready = new Map<string, number>();
      const running = new Set<string>();
      const sent: number[] = [];
      let most = 0;
      const parser = docParser({
        url: "http://service",
        atOnce,
        maxWaiting,
        fetch: inside((url, { body }) => {
          if (body instanceof FormData) {
            const name = (body.get("files") as File).name;
            running.add(name);
            most = Math.max(most, running.size);
            sent.push(Number.parseInt(name, 10));
            ready.set(name, Date.now() + (files[Number.parseInt(name, 10)]?.takes ?? 0));
            return Response.json({ task_id: name, task_status: "pending" });
          }
          const name = /([^/]+?)(\?.*)?$/.exec(url)?.[1] ?? "";
          if (url.includes("/status/")) {
            const finished = Date.now() >= (ready.get(name) ?? 0);
            return Response.json({ task_id: name, task_status: finished ? "success" : "started" });
          }
          running.delete(name);
          return Response.json({ status: "success", document: { md_content: `Text of ${name}` } });
        }),
      });

      const came: number[] = [];
      const ends = await settled(
        Promise.all(
          files.map(async ({ at, leavesAfter }, i) => {
            await new Promise((later) => setTimeout(later, at));
            came.push(i);
            const stop = new AbortController();
            if (leavesAfter !== null)
              setTimeout(() => {
                stop.abort("left");
                running.delete(`${i}.pdf`);
              }, leavesAfter);
            return parser.parse(`${i}.pdf`, file, stop.signal).then(
              ({ text }) => text,
              (e) => (e === "left" ? "left" : `${e.code} after ${Date.now() - start - at}`),
            );
          }),
        ),
      );

      expect(most).toBeLessThanOrEqual(atOnce);
      // First come, first served.
      expect(sent).toEqual(came.filter((i) => sent.includes(i)));
      if (ends.status !== "fulfilled") throw ends.reason;
      ends.value.forEach((end, i) => {
        const possible = [`Text of ${i}.pdf`, "unavailable after 0"];
        if (files[i]?.leavesAfter !== null) possible.push("left");
        expect(possible).toContain(end);
      });
      // Nobody is sent away while there is room for everybody.
      if (files.length <= atOnce + maxWaiting)
        expect(ends.value).not.toContain("unavailable after 0");
      // Whoever finished or left gave the place back.
      const after = await settled(
        Promise.all(Array.from({ length: atOnce }, (_, i) => parser.parse(`${i}.pdf`, file))),
      );
      expect(after.status).toBe("fulfilled");
    }),
    runs(60),
  );
});
