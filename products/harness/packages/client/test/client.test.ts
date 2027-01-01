import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHarnessClient, type HarnessEvent } from "../src/index.ts";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => void vi.useRealTimers());

const event = (seq: number, message = "x"): HarnessEvent => ({
  ...{ seq, time: "", conversationId: "c", turnId: "t" },
  ...{ type: "notice", message },
});
const line = (one: HarnessEvent) => `data: ${JSON.stringify(one)}\n\n`;
const refusal = (status: number, code: string) =>
  Response.json({ error: { code, message: "No." } }, { status });
/** Sends its parts and then stays open, or ends. */
const stream = (parts: (string | Uint8Array)[], ends = false) =>
  new Response(
    new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        for (const part of parts)
          controller.enqueue(typeof part === "string" ? encoder.encode(part) : part);
        if (ends) controller.close();
      },
    }),
  );

/** A client whose server gives these answers in turn, and the last one for ever. */
function clientOf(...answers: (() => Response)[]) {
  const asked: { url: string; token: string | null }[] = [];
  let tokens = 0;
  const client = createHarnessClient({
    baseUrl: "http://server/",
    token: async () => `token-${++tokens}`,
    fetch: async (url, init) => {
      asked.push({ url: String(url), token: new Headers(init?.headers).get("authorization") });
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (!answer) throw new Error("There is no answer.");
      return answer();
    },
  });
  return { client, asked };
}

/** The first `count` events, while the time between tries passes at once. */
async function take(events: AsyncGenerator<HarnessEvent>, count: number): Promise<HarnessEvent[]> {
  const taken: HarnessEvent[] = [];
  let done = false;
  const reading = (async () => {
    for await (const one of events) if (taken.push(one) === count) break;
  })().finally(() => {
    done = true;
  });
  reading.catch(() => {});
  while (!done) await vi.advanceTimersByTimeAsync(1_000);
  await reading;
  return taken;
}

it("carries on where a lost connection ended", async () => {
  const { client, asked } = clientOf(
    () => stream([line(event(1)), line(event(2))], true),
    () => stream([line(event(3))]),
  );
  expect(await take(client.events("c"), 3)).toEqual([event(1), event(2), event(3)]);
  expect(asked.map(({ url }) => url)).toEqual([
    "http://server/v1/conversations/c/events?after=0",
    "http://server/v1/conversations/c/events?after=2",
  ]);
});

it("connects again when the connection has gone quiet without ending", async () => {
  const { client, asked } = clientOf(
    () => stream([]),
    () => stream([line(event(1))]),
  );
  expect(await take(client.events("c"), 1)).toEqual([event(1)]);
  expect(asked).toHaveLength(2);
});

it("reads events that arrive in pieces, even within a letter", async () => {
  const bytes = new TextEncoder().encode(line(event(1, "grüß dich 🙂")));
  const pieces = Array.from(bytes, (byte) => Uint8Array.of(byte));
  const { client } = clientOf(() => stream([": \n\n", ...pieces]));
  expect(await take(client.events("c"), 1)).toEqual([event(1, "grüß dich 🙂")]);
});

it("replaces a token that ran out, also right after the server was away", async () => {
  const { client, asked } = clientOf(
    () => refusal(503, "upstream"),
    () => refusal(401, "unauthorized"),
    () => stream([line(event(1))]),
  );
  expect(await take(client.events("c"), 1)).toEqual([event(1)]);
  expect(asked.map(({ token }) => token)).toEqual([1, 2, 3].map((n) => `Bearer token-${n}`));
});

it.each([
  ["a token that is refused again", () => refusal(401, "unauthorized"), 2],
  ["a conversation that is gone", () => refusal(404, "not_found"), 1],
])("gives up on %s", async (_, answer, tries) => {
  const { client, asked } = clientOf(answer);
  await expect(take(client.events("c"), 1)).rejects.toMatchObject({ message: "No." });
  expect(asked).toHaveLength(tries);
});

it.each(["<html>Bad gateway</html>", "null", '"Bad gateway"', '{"error":null}', '{"error":"No."}'])(
  "has an error to show when something other than our server answers %s",
  async (body) => {
    const { client } = clientOf(() => new Response(body, { status: 502 }));
    await expect(client.models()).rejects.toMatchObject({
      ...{ code: "internal", status: 502, message: "The server answered 502." },
    });
  },
);

/** What a server does that has taken a request and will never be done with it. */
const faults = {
  "says nothing": () => new Promise<Response>(() => {}),
  "stops in the middle of its answer": async () => stream(['{"id":']),
  "drops the connection": () => Promise.reject<Response>(new TypeError("fetch failed")),
  "fails for a reason that nobody expected": async () => refusal(500, "internal"),
};
it.each(Object.keys(faults) as (keyof typeof faults)[])(
  "gives up on a server that %s, and can ask again",
  async (fault) => {
    let answer: () => Promise<Response> = faults[fault];
    const client = createHarnessClient({ baseUrl: "http://server", fetch: () => answer() });
    const ends = Promise.allSettled([
      client.conversation("c"),
      client.send("c", { text: "hi", model: "m" }),
      client.image("c", "i"),
    ]);
    const over = vi.fn();
    void ends.then(over);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(over).toHaveBeenCalled();
    expect((await ends).map(({ status }) => status)).toEqual(Array(3).fill("rejected"));
    answer = async () => Response.json({ turnId: "t" });
    expect(await client.send("c", { text: "hi", model: "m" })).toEqual({ turnId: "t" });
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("says that what it asked for may have been done", async () => {
  const client = createHarnessClient({ baseUrl: "http://server", fetch: faults["says nothing"] });
  const over = vi.fn();
  client.interrupt("c").catch(over);
  await vi.advanceTimersByTimeAsync(121_000);
  expect(over.mock.calls).toMatchObject([
    [{ name: "TimeoutError", message: expect.stringContaining("may have been done") }],
  ]);
});

it("gives pictures more time, because a line can be slow", async () => {
  const client = createHarnessClient({ baseUrl: "http://server", fetch: faults["says nothing"] });
  const over = vi.fn();
  const images = [{ mediaType: "image/png", data: "iVBORw0KGgo=" } as const];
  client.send("c", { text: "hi", model: "m", images }).catch(over);
  await vi.advanceTimersByTimeAsync(290_000);
  expect(over).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(11_000);
  expect(over).toHaveBeenCalled();
});

it.each(["the server", "its token"])("connects again when %s gives no answer", async (silent) => {
  const never = () => new Promise<never>(() => {});
  const waits = { "the server": true, "its token": true, [silent]: false };
  /** The first time, one of them is silent. */
  const once = <T>(what: keyof typeof waits, value: () => T) => {
    if (waits[what]) return Promise.resolve(value());
    waits[what] = true;
    return never();
  };
  const client = createHarnessClient({
    baseUrl: "http://server",
    token: () => once("its token", () => "token"),
    fetch: () => once("the server", () => stream([line(event(1))])),
  });
  const taken = vi.fn();
  void client.events("c").next().then(taken);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(taken).toHaveBeenCalledWith({ done: false, value: event(1) });
});
