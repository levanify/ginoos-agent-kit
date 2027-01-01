/** Streams of Node and of the web. Both sides have the same classes, and each calls them by types of its own. */
import { Readable } from "node:stream";
import type { ReadableStream as NodeStream } from "node:stream/web";

export const toWeb = (from: Readable): ReadableStream<Uint8Array<ArrayBuffer>> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same class with other types
  Readable.toWeb(from) as ReadableStream<Uint8Array<ArrayBuffer>>;

export const fromWeb = (from: ReadableStream): Readable =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same class with other types
  Readable.fromWeb(from as NodeStream);
