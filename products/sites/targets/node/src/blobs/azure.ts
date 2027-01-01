import { attempt, type Blobs, fault, type LibraryFailed } from "@agent-sites/core";
import { DefaultAzureCredential } from "@azure/identity";
import { BlobServiceClient } from "@azure/storage-blob";
import { Effect, Redacted } from "effect";
import type { AzureAccount } from "./accounts.ts";
import { Away, inTime, isBusy, passing, told } from "./trouble.ts";

export const azureBlobs = Effect.fnUntraced(function* (account: AzureAccount, name: string) {
  const service =
    "connectionString" in account
      ? BlobServiceClient.fromConnectionString(Redacted.value(account.connectionString))
      : new BlobServiceClient(account.accountUrl, new DefaultAzureCredential());
  const container = service.getContainerClient(name);
  const asked = <A>(work: Effect.Effect<A, LibraryFailed>) =>
    told(`container ${name}`, inTime("Azure", Effect.catchTag(work, "LibraryFailed", said)));
  yield* asked(attempt((abortSignal) => container.createIfNotExists({ abortSignal })));
  const blobs: Blobs["Service"] = {
    put: (key, bytes) =>
      Effect.asVoid(
        asked(
          attempt((abortSignal) =>
            container.getBlockBlobClient(key).uploadData(bytes, { abortSignal }),
          ),
        ),
      ),
    get: (key) =>
      asked(
        attempt((abortSignal) =>
          container.getBlobClient(key).downloadToBuffer(0, undefined, { abortSignal }),
        ).pipe(
          Effect.map((bytes) => new Uint8Array(bytes)),
          Effect.catchIf(
            ({ cause }) => statusOf(cause) === 404,
            () => Effect.succeed(null),
          ),
        ),
      ),
    delete: (keys) =>
      Effect.forEach(
        keys,
        (key) =>
          asked(
            attempt((abortSignal) => container.getBlobClient(key).deleteIfExists({ abortSignal })),
          ),
        { concurrency: 20, discard: true },
      ),
  };
  return blobs;
});

/** Of what Azure answered, also when it was asked who we are. */
const statusOf = (error: unknown) =>
  error instanceof Error && "statusCode" in error && typeof error.statusCode === "number"
    ? error.statusCode
    : null;

const said = (failed: LibraryFailed) => {
  const status = statusOf(failed.cause);
  const why = status === null ? passing(failed.cause) : isBusy(status) && `status ${status}`;
  return why ? new Away({ why: `Azure did not do what it was asked: ${why}.` }) : fault(failed);
};
