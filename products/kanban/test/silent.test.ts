/** The page does not wait for ever for its server. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { atEnd } from "@miso-agent-stack/testing";
import { test, vi } from "vitest";
import { whoAmI } from "../web/api.ts";

const silences: Record<string, (response: ServerResponse) => void> = {
  "says nothing": () => {},
  "stops in the middle": (response) => {
    response.writeHead(200, { "content-length": 1000 });
    response.write('{"person":');
  },
  "stops in the middle of a refusal": (response) => {
    response.writeHead(503, { "content-length": 1000 });
    response.write('{"error":');
  },
};
for (const [name, silence] of Object.entries(silences))
  test(
    `a server that ${name} is given up after a minute`,
    {
      timeout: 10_000,
    },
    async (t) => {
      const begun = Promise.withResolvers<void>();
      const server = createServer((_, response) => {
        silence(response);
        begun.resolve();
      }).listen(0, "127.0.0.1");
      await once(server, "listening");
      atEnd(t, () => {
        server.closeAllConnections();
        server.close();
      });
      const { port } = server.address() as AddressInfo;
      const real = fetch;
      vi.spyOn(globalThis, "fetch").mockImplementation((path, init) =>
        real(new URL(String(path), `http://127.0.0.1:${port}`), init),
      );
      vi.useFakeTimers({ toFake: ["setTimeout"] });
      const asked = whoAmI();
      await begun.promise;
      vi.advanceTimersByTime(60_000);
      // Without a code, because nobody knows what the server did.
      await assert.rejects(asked, (error) => {
        assert(error instanceof Error && !("code" in error), String(error));
        return /did not answer/.test(error.message);
      });
    },
  );

test("without its database the server does not know what it did, so the page is not told no", async () => {
  const says = (status: number, error: string) =>
    vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json({ status, error, message: "No" }, { status }));
  says(503, "unavailable");
  await assert.rejects(whoAmI(), (error) => {
    assert(error instanceof Error && !("code" in error));
    return error.message === "No";
  });
  says(409, "conflict");
  await assert.rejects(whoAmI(), { code: "conflict", message: "No" });
});
