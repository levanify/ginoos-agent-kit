/** Work of a library, the disk or a store, which answers with a promise. */
import { Effect, Schema } from "effect";

/** It said no. `cause` is what it said, and may hold what somebody wrote. */
export class LibraryFailed extends Schema.TaggedError<
  LibraryFailed,
  { readonly brand: unique symbol }
>()("LibraryFailed", { cause: Schema.Unknown }) {}

/** For work that may fail in a way that we can do something about. */
export const attempt = <A>(
  work: (signal: AbortSignal) => PromiseLike<A>,
): Effect.Effect<A, LibraryFailed> =>
  Effect.tryPromise({ try: work, catch: (cause) => new LibraryFailed({ cause }) });

/** For whoever runs the server, such as a full disk: it is logged, and the caller hears of a fault. */
// oxlint-disable-next-line kit/no-or-die -- nobody who asks can do anything about it, and a fault says so and is logged
export const fault = ({ cause }: LibraryFailed) => Effect.die(cause);

/** For work that has no reason to fail. */
export const certain = <A>(work: (signal: AbortSignal) => PromiseLike<A>): Effect.Effect<A> =>
  Effect.catchTag(attempt(work), "LibraryFailed", fault);

/**
 * The same bytes for what takes those of one thread only, such as `Response`. They are nearly always
 * of one, and then nothing is copied.
 */
export const plainBytes = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);

/** Lets go of an answer that nobody reads to its end. */
export const discard = ({ body }: Response): Effect.Effect<void> =>
  body ? certain(() => body.cancel()) : Effect.void;
