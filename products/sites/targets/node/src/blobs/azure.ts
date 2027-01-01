import { attempt, type Blobs, certain, fault } from "@agent-sites/core";
import { DefaultAzureCredential } from "@azure/identity";
import { BlobServiceClient, RestError } from "@azure/storage-blob";
import { Effect, Redacted } from "effect";
import { type AzureAccount, LONGEST_SEND } from "./accounts.ts";

export const azureBlobs = Effect.fnUntraced(function* (account: AzureAccount, name: string) {
  const service =
    "connectionString" in account
      ? BlobServiceClient.fromConnectionString(Redacted.value(account.connectionString))
      : new BlobServiceClient(account.accountUrl, new DefaultAzureCredential());
  const container = service.getContainerClient(name);
  const inTime = <A, E>(work: Effect.Effect<A, E>) =>
    Effect.timeoutOrElse(work, {
      duration: LONGEST_SEND,
      orElse: () =>
        Effect.die(
          new Error(`Azure had no complete answer within a minute. Check container ${name}.`),
        ),
    });
  yield* inTime(certain((abortSignal) => container.createIfNotExists({ abortSignal })));
  const blobs: Blobs["Service"] = {
    put: (key, bytes) =>
      Effect.asVoid(
        inTime(
          certain((abortSignal) =>
            container.getBlockBlobClient(key).uploadData(bytes, { abortSignal }),
          ),
        ),
      ),
    get: (key) =>
      inTime(
        attempt((abortSignal) =>
          container.getBlobClient(key).downloadToBuffer(0, undefined, { abortSignal }),
        ),
      ).pipe(
        Effect.map((bytes) => new Uint8Array(bytes)),
        Effect.catchTag("LibraryFailed", (failed) =>
          failed.cause instanceof RestError && failed.cause.statusCode === 404
            ? Effect.succeed(null)
            : fault(failed),
        ),
      ),
    delete: (keys) =>
      Effect.forEach(
        keys,
        (key) =>
          inTime(
            certain((abortSignal) => container.getBlobClient(key).deleteIfExists({ abortSignal })),
          ),
        { concurrency: 20, discard: true },
      ),
  };
  return blobs;
});
