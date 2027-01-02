/** What a source hears of its request. `packages/product` tests which addresses are on the internet. */
import dns from "node:dns";
import { Effect } from "effect";
import { expect, test, vi } from "vitest";
import { outbound } from "../src/outbound.ts";

const send = (address: string, init?: RequestInit) =>
  Effect.runPromise(Effect.flip(outbound.send(new Request(address, init))));
type Answer = (error: Error | null, found: dns.LookupAddress[]) => void;
const answering = (error: Error | null, ...addresses: string[]) => {
  const found = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  const lookup = (_host: string, _options: object, done: Answer) => done(error, found);
  vi.spyOn(dns, "lookup").mockImplementation(lookup as never);
};

test("what leads to a private system is refused, and the source says why", async () => {
  const why = { code: "upstream", message: expect.stringContaining("private or reserved") };
  for (const addresses of [["127.0.0.1"], ["1.1.1.1", "10.0.0.1"], ["::1"]]) {
    answering(null, ...addresses);
    expect(await send("https://data.example.com/")).toMatchObject(why);
  }
  for (const address of ["https://169.254.169.254/", "https://2130706433/", "https://[::1]/"])
    expect(await send(address)).toMatchObject(why);
});

test("anything but a GET with https is refused", async () => {
  const why = { code: "upstream", message: expect.stringContaining("Only GET") };
  expect(await send("http://data.example.com/")).toMatchObject(why);
  expect(await send("https://data.example.com/", { method: "POST" })).toMatchObject(why);
});

test("of what went wrong on the way, the source says the name that the system has for it", async () => {
  answering(Object.assign(new Error("no such name"), { code: "ENOTFOUND" }));
  expect(await send("https://data.example.com/")).toMatchObject({
    ...{ _tag: "NoAnswer", code: "ENOTFOUND" },
  });
});
