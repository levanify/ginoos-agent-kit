/** The dashboard does not wait for ever for its server. */
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { apiFor } from "../../web/js/api.js";

const real = { fetch, timeout: AbortSignal.timeout.bind(AbortSignal) };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const starts = (status: number) => (response: ServerResponse) => {
  response.writeHead(status, { "content-length": 1000 });
  response.write("{");
};
const api = apiFor(null);
it.each([
  ["says nothing", () => {}, () => api.me(), /did not answer/],
  ["stops in the middle", starts(200), () => api.me(), /did not answer/],
  ["stops in the middle of a refusal", starts(500), () => api.me(), /did not answer/],
  [
    "says nothing about a change",
    () => {},
    () => api.forgetFact("f_1"),
    /did not answer.*may still be done/,
  ],
  ["says nothing when somebody signs out", () => {}, () => api.signOut(), /may still be signed in/],
])(
  "a server that %s is given up",
  async (_, silence, ask, said) => {
    const server = createServer((_, response) => silence(response)).listen(0, "127.0.0.1");
    await new Promise((listening) => {
      server.once("listening", listening);
    });
    const { port } = server.address() as AddressInfo;
    vi.stubGlobal("fetch", (path: string, init: RequestInit) =>
      real.fetch(`http://127.0.0.1:${port}${path}`, init),
    );
    // A thousand times as fast.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => real.timeout(ms / 1000));
    try {
      await expect(ask()).rejects.toThrow(said);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  },
  3_000,
);
