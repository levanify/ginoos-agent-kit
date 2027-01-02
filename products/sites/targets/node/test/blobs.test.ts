import { execFileSync } from "node:child_process";
import fs, { mkdtemp, open, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Blobs, providerOf } from "@agent-sites/core";
import { conformance } from "@agent-sites/core/testing";
import { ConfigProvider, Effect, Exit, Fiber, Logger, Option, Redacted } from "effect";
import { TestClock } from "effect/testing";
import { expect, test, vi } from "vitest";
import { azureBlobs } from "../src/blobs/azure.ts";
import { fileBlobs } from "../src/blobs/files.ts";
import { awsCredentials, s3Blobs } from "../src/blobs/s3.ts";
import { readS3Account } from "../src/settings.ts";
import { type Fault, faulty, moveUntil } from "./faults.ts";
import { createBucket, needs, s3Keys, sqliteHarness } from "./support.ts";

const endpoint = needs("TEST_S3_ENDPOINT", "S3");
if (endpoint) {
  const options = { region: "us-east-1", endpoint };
  const keys = (secret: string) =>
    Effect.succeed({ accessKeyId: s3Keys.accessKeyId, secretAccessKey: Redacted.make(secret) });
  const right = keys(s3Keys.secretAccessKey);
  const read = (bucket: string, credentials = right) =>
    Effect.runPromise(s3Blobs({ ...options, bucket }, credentials).get("a"));
  conformance("S3", async () => {
    await createBucket(endpoint, "conformance");
    return sqliteHarness(s3Blobs({ ...options, bucket: "conformance" }, right));
  });

  test("a missing bucket or a wrong key is an error, not a missing blob", async () => {
    await expect(read("absent")).rejects.toThrow(/bucket/i);
    await expect(read("conformance", keys("wrong"))).rejects.toThrow(/403/);
  });
}

const azurite = needs("TEST_AZURE_CONNECTION_STRING", "Azure Blob Storage");
if (azurite)
  conformance("Azure Blob Storage", async () =>
    sqliteHarness(
      await Effect.runPromise(
        azureBlobs({ connectionString: Redacted.make(azurite) }, "conformance"),
      ),
    ),
  );

/**
 * What `ask` gives while the storage has this fault, and the log. The clock moves as far as it has to if the storage is
 * silent. Otherwise it is the real one, because libraries wait between their tries.
 */
const during = (
  storage: Pick<Awaited<ReturnType<typeof faulty>>, "faults">,
  faults: Fault[],
  ask: Effect.Effect<unknown, { code: string }>,
  isSilent = faults.some((fault) => fault === "silent" || fault === "half"),
) => {
  const lines: string[] = [];
  const logs = Logger.layer([Logger.make(({ message }) => void lines.push(String(message)))]);
  return Effect.gen(function* () {
    storage.faults.push(...faults);
    const asking = yield* Effect.forkChild(Effect.exit(ask));
    if (isSilent) yield* moveUntil(() => asking.pollUnsafe() !== undefined);
    const exit = yield* Fiber.join(asking);
    const refusal = Option.getOrNull(Exit.findErrorOption(exit));
    return { isDone: Exit.isSuccess(exit), code: refusal?.code, exit: String(exit), lines };
  }).pipe(Effect.provide(isSilent ? [TestClock.layer(), logs] : [logs]), Effect.runPromise);
};
const all = (blobs: Blobs["Service"]) => [
  blobs.put("site/file", new Uint8Array([1])),
  blobs.get("site/file"),
  blobs.delete(["site/file"]),
];
/** The caller may try again, and whoever runs the server reads why. */
const away = (why: RegExp, place: string) => ({
  code: "unavailable",
  lines: [expect.stringMatching(why)],
  exit: expect.not.stringContaining(place),
});

test("S3 that does not answer or is too busy is unavailable, and a wrong key is a fault of ours", async () => {
  const storage = await faulty((_, response) => response.end("file"));
  const s3At = (endpoint: string) =>
    s3Blobs(
      { bucket: "files", region: "us-east-1", endpoint },
      Effect.succeed({ accessKeyId: "key", secretAccessKey: Redacted.make("secret") }),
    );
  for (const ask of all(s3At(storage.url))) {
    for (const fault of ["silent", "half"] as const)
      expect(await during(storage, [fault], ask)).toMatchObject(
        away(/no complete answer within a minute\. Check bucket files\./, "bucket"),
      );
    expect(await during(storage, ["refused"], ask)).toMatchObject({
      ...{ code: undefined, exit: expect.stringMatching(/403 AccessDenied/), lines: [] },
    });
    for (const fault of ["cut", "busy"] as const)
      expect(await during(storage, [fault], ask)).toMatchObject({ isDone: true, lines: [] });
    expect(await during(storage, ["cut", "cut", "cut"], ask)).toMatchObject(
      away(/failed with \w+\. Check bucket files\./, "bucket"),
    );
    const busy = Array.from({ length: 5 }, () => "busy" as const);
    expect(await during(storage, busy, ask)).toMatchObject(away(/503 SlowDown/, "bucket"));
  }
  storage.close();
  for (const ask of all(s3At(storage.url)))
    expect(await during(storage, [], ask)).toMatchObject(away(/ECONNREFUSED/, "bucket"));
  // Nobody has this name, and waiting does not change that.
  for (const ask of all(s3At("http://[")))
    expect(await during(storage, [], ask)).toMatchObject({ isDone: false, code: undefined });
});

test("Azure that does not answer or is too busy is unavailable, also at the start", async () => {
  const storage = await faulty((_, response) => response.writeHead(201).end());
  const key = Buffer.from("key").toString("base64");
  const open = azureBlobs(
    {
      connectionString: Redacted.make(
        `DefaultEndpointsProtocol=http;AccountName=a;AccountKey=${key};BlobEndpoint=${storage.url}/a;`,
      ),
    },
    "files",
  );
  // The library waits between its tries, up to half a minute in all. Our own limit of a minute stays.
  const { setTimeout: wait } = globalThis;
  const hurry = vi
    .spyOn(globalThis, "setTimeout")
    .mockImplementation((done, ms, ...given) => wait(done, (ms ?? 0) < 60_000 ? 1 : ms, ...given));
  const late = away(/no complete answer within a minute\. Check container files\./, "container");
  expect(await during(storage, ["silent"], open)).toMatchObject(late);
  const blobs = await Effect.runPromise(open);
  for (const ask of all(blobs)) {
    for (const fault of ["silent", "half"] as const)
      expect(await during(storage, [fault], ask)).toMatchObject(late);
    expect(await during(storage, ["refused"], ask)).toMatchObject({
      ...{ isDone: false, code: undefined, lines: [] },
    });
    const busy = Array.from({ length: 4 }, () => "busy" as const);
    expect(await during(storage, busy, ask)).toMatchObject(away(/status 503/, "container"));
  }
  storage.close();
  for (const ask of all(blobs))
    expect(await during(storage, [], ask)).toMatchObject(away(/asked: \w+\. Check/, "container"));
  hurry.mockRestore();
});

test("a disk that does not answer is unavailable, and a folder that cannot be written is a fault of ours", async () => {
  const folder = await mkdtemp(join(tmpdir(), "agent-sites-"));
  const blobs = fileBlobs(folder);
  const calm = { faults: [] };
  await Effect.runPromise(blobs.put("site/file", new Uint8Array([1])));
  const [name = ""] = (await readdir(folder, { recursive: true })).filter((each) => each[2]);
  const path = join(folder, name);
  await rm(path);
  // Whoever opens it waits for somebody who writes.
  execFileSync("mkfifo", [path]);
  expect(await during(calm, [], blobs.get("site/file"), true)).toMatchObject(
    away(/no complete answer within a minute\. Check the disk with/, folder),
  );
  const writer = await open(path, "w");
  await writer.close();

  const busy = vi
    .spyOn(fs, "readFile")
    .mockRejectedValue(Object.assign(new Error("too many open files"), { code: "EMFILE" }));
  syncBuiltinESMExports();
  expect(await during(calm, [], blobs.get("site/file"))).toMatchObject(away(/EMFILE/, folder));
  busy.mockRestore();
  syncBuiltinESMExports();

  const nowhere = fileBlobs(path);
  expect(await during(calm, [], nowhere.put("site/file", new Uint8Array([1])))).toMatchObject({
    ...{ isDone: false, code: undefined, lines: [] },
  });
});

test("the role of an ECS task is fetched once, reused, and replaced before it expires", async () => {
  let served = 0;
  let lifetimeMs = 60 * 60_000;
  const server = createServer((request, response) => {
    if (request.headers.authorization !== "task-token") {
      response.writeHead(403).end();
      return;
    }
    served++;
    response.end(
      JSON.stringify({
        AccessKeyId: `key${served}`,
        SecretAccessKey: "secret",
        Token: "session",
        Expiration: new Date(Date.now() + lifetimeMs).toISOString(),
      }),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const env = {
    AWS_CONTAINER_CREDENTIALS_FULL_URI: `http://127.0.0.1:${port}/role`,
    AWS_CONTAINER_AUTHORIZATION_TOKEN: "task-token",
  };
  const credentialsFrom = async (from: Record<string, string>) => {
    const reading = Effect.flatMap(readS3Account, awsCredentials).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, providerOf(from)),
    );
    const credentials = await Effect.runPromise(reading);
    return async () => {
      const { sessionToken, ...found } = await Effect.runPromise(credentials);
      return { ...found, sessionToken: sessionToken && Redacted.value(sessionToken) };
    };
  };
  try {
    const lasting = await credentialsFrom(env);
    const first = await Promise.all([lasting(), lasting()]);
    expect(first.map((c) => c.accessKeyId)).toEqual(["key1", "key1"]);
    expect(await lasting()).toMatchObject({ accessKeyId: "key1", sessionToken: "session" });

    lifetimeMs = 60_000;
    const expiring = await credentialsFrom(env);
    expect((await expiring()).accessKeyId).toBe("key2");
    expect((await expiring()).accessKeyId).toBe("key3");
    server.close();
    server.closeAllConnections();
    // Still valid for a minute, so an unreachable endpoint does not stop the server yet.
    expect((await expiring()).accessKeyId).toBe("key3");
  } finally {
    server.close();
  }
  await expect(credentialsFrom({})).rejects.toThrow(/task role/);
});
