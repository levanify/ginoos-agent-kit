/** What the core hears of a request to the internet. `packages/product` tests which addresses are on it. */
import dns from "node:dns";
import { afterEach, expect, test, vi } from "vitest";
import { createOutbound } from "../src/outbound.ts";

const outbound = createOutbound();
type Answer = (error: Error | null, found: dns.LookupAddress[]) => void;
const answering = (error: Error | null, ...addresses: string[]) => {
  const found = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  const lookup = (_host: string, _options: object, done: Answer) => done(error, found);
  return vi.spyOn(dns, "lookup").mockImplementation(lookup as unknown as typeof dns.lookup);
};
afterEach(() => void vi.restoreAllMocks());

test("what leads to a private system is refused, and the one who gave the address hears why", async () => {
  const why = { code: "upstream", message: expect.stringContaining("private or reserved") };
  for (const addresses of [["127.0.0.1"], ["1.1.1.1", "10.0.0.1"], ["::1"]]) {
    answering(null, ...addresses);
    await expect(outbound(new Request("https://app.example.com/"))).rejects.toMatchObject(why);
  }
  for (const address of ["https://169.254.169.254/", "https://2130706433/", "https://[::1]/"])
    await expect(outbound(new Request(address))).rejects.toMatchObject(why);
});

test("anything but a GET with https is refused", async () => {
  const why = { code: "upstream", message: expect.stringContaining("Only GET") };
  await expect(outbound(new Request("http://app.example.com/"))).rejects.toMatchObject(why);
  const post = new Request("https://app.example.com/", { method: "POST" });
  await expect(outbound(post)).rejects.toMatchObject(why);
});

test("what went wrong on the way comes back as it was", async () => {
  const gone = Object.assign(new Error("no such name"), { code: "ENOTFOUND" });
  answering(gone);
  await expect(outbound(new Request("https://app.example.com/"))).rejects.toBe(gone);
});
