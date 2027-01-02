/** The same promises from every store. An S3 one is asked too with AGENT_BRAIN_TEST_S3=s3://<bucket> AGENT_BRAIN_TEST_S3_ENDPOINT=http://... and the usual AWS keys. */

import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { must } from "@miso-agent-stack/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { filesFrom } from "../src/index.js";

const folder = await mkdtemp(join(tmpdir(), "brain-files-"));
afterAll(() => rm(folder, { recursive: true, force: true }));
const s3 = process.env.AGENT_BRAIN_TEST_S3;
const stores = [
  ["a folder", filesFrom(folder)] as const,
  ...(s3
    ? [
        [
          "S3",
          filesFrom(`${s3}/test-${randomBytes(4).toString("hex")}`, {
            endpoint: process.env.AGENT_BRAIN_TEST_S3_ENDPOINT,
          }),
        ] as const,
      ]
    : []),
];

describe.each(stores)("%s", (_, store) => {
  it("gives back what it was given, and says when there is nothing", async () => {
    const bytes = new Uint8Array(randomBytes(6_000_000));
    await store.put("b1/s_1", bytes, "application/pdf");
    expect(Buffer.compare(must(await store.get("b1/s_1")), bytes)).toBe(0);
    expect(await store.get("b1/s_2")).toBeNull();
    await store.put("b1/s_1", new Uint8Array(), "text/plain");
    expect(await store.get("b1/s_1")).toHaveLength(0);
  });
  it("forgets one file, or all of a brain and no other", async () => {
    for (const key of ["b2/s_1", "b2/s_2", "b22/s_1"])
      await store.put(key, new Uint8Array([1]), "text/plain");
    await store.remove("b2/s_1");
    await store.remove("b2/s_1");
    expect([await store.get("b2/s_1"), await store.get("b2/s_2")]).toEqual([
      null,
      new Uint8Array([1]),
    ]);
    await store.removeAll("b2");
    await store.removeAll("b2");
    expect([await store.get("b2/s_2"), await store.get("b22/s_1")]).toEqual([
      null,
      new Uint8Array([1]),
    ]);
  });
  it("is never led out of itself", async () => {
    await expect((async () => store.get("../secret"))()).rejects.toThrow(/Not a key/);
  });
});
it("leaves no half files in the folder, and knows which places it cannot use", async () => {
  expect((await readdir(folder, { recursive: true })).filter((f) => f.endsWith(".part"))).toEqual(
    [],
  );
  expect(() => filesFrom("ftp://x/y")).toThrow(/Cannot keep files/);
});

describe("an S3 store that breaks", () => {
  /** What it does with each request, in turn. After that it works. */
  const faults: ((res: ServerResponse) => void)[] = [];
  const silent = () => {};
  let asked = 0;
  const server = createServer((req, res) => {
    asked++;
    req.resume();
    const fault = faults.shift();
    if (fault) fault(res);
    else
      req.on("end", () => {
        res.end(req.method === "GET" ? "kept" : undefined);
      });
  });
  let store: ReturnType<typeof filesFrom>;
  // The shared setup takes them back after every test.
  beforeEach(() => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
  });
  beforeAll(async () => {
    await new Promise<void>((done) => {
      server.listen(0, "127.0.0.1", done);
    });
    const address = server.address();
    store = filesFrom("s3://kept/brains", {
      endpoint: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`,
      silentMs: 200,
    });
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  const half = (res: ServerResponse) => {
    res.writeHead(200, { "content-length": 1000 });
    res.write("half");
  };

  it("is given up when it never answers, and asked again the next time", async () => {
    for (const ask of [
      () => store.get("b1/s_1"),
      () => store.put("b1/s_1", new Uint8Array([1]), "text/plain"),
      () => store.remove("b1/s_1"),
      () => store.removeAll("b1"),
    ]) {
      asked = 0;
      faults.push(silent, silent, silent);
      await expect(ask()).rejects.toThrow(/timed out/);
      expect(asked).toBe(3);
    }
    expect(Buffer.from(must(await store.get("b1/s_1"))).toString()).toBe("kept");
  });
  it("is given up when it stops in the middle of a file", async () => {
    faults.push(half);
    await expect(store.get("b1/s_1")).rejects.toThrow();
    expect(Buffer.from(must(await store.get("b1/s_1"))).toString()).toBe("kept");
  });
  it("is asked again when it breaks once", async () => {
    faults.push(
      (res) => {
        res.destroy();
      },
      (res) => {
        res.writeHead(503).end();
      },
    );
    expect(Buffer.from(must(await store.get("b1/s_1"))).toString()).toBe("kept");
  });
});
