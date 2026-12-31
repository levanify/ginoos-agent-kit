/** What programs without Effect call. They get values, promises, and errors that they can catch. */
import { isRefusal } from "@agent-kit/product/effect";
import { Effect, Result } from "effect";
import {
  type ClientOptions,
  isVideoId,
  makeVideoClient,
  type VideoFailure,
  type WrongArchive,
} from "./calls.ts";
import type { Cut, Media, Misplaced, Operation, Video } from "./cut.ts";
import { changed as revisionChanged } from "./errors.ts";
import { cutUp, fits } from "./timeline.ts";

export class Refusal extends Error {
  readonly refused: string;
  readonly status: number;
  constructor(status: number, refused: string, message: string) {
    super(message);
    this.status = status;
    this.refused = refused;
  }
}
/** Our own refusal as the one that programs know. Anything else stays as it is. */
export const refusalOf = (error: unknown): unknown =>
  isRefusal(error) ? new Refusal(error.status, error.code, error.message) : error;

export const changed = () => {
  const { status, code, message } = revisionChanged();
  return new Refusal(status, code, message);
};
export function invalid(reason: string): never {
  throw new Refusal(400, "invalid", reason);
}
const resultOf = <A, E>(result: Result.Result<A, E>): A => Result.getOrThrowWith(result, refusalOf);

export const validateCut = (cut: Cut, assets: readonly Media[]): void => resultOf(fits(cut, assets));
export const applyOperations = (input: Video, operations: readonly Operation[]): Video =>
  resultOf(cutUp(input, operations)).cut;
/** The clips that the operations left out of place. */
export const misplaced = (input: Cut, operations: readonly Operation[]): Misplaced[] =>
  resultOf(cutUp(input, operations)).misplaced;

export class VideoError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const errorOf = (failure: VideoFailure | WrongArchive): unknown => {
  switch (failure._tag) {
    case "VideoRefused":
      return new VideoError(failure.status, failure.message);
    // What `fetch` threw, or what is wrong with the answer.
    case "VideoUnreachable":
      return failure.cause;
    default:
      return new Error(failure.message);
  }
};

type Client = ReturnType<typeof makeVideoClient>;
type Promised<Method> = Method extends (...input: infer Input) => Effect.Effect<infer A, infer _>
  ? (...input: Input) => Promise<A>
  : never;
/** Video for another program, over HTTP. The token goes only to this origin. */
export function createClient(options: Omit<ClientOptions, "token"> & { readonly token: string }) {
  const client = makeVideoClient(options);
  const promise =
    <Input extends unknown[], A>(
      method: (...input: Input) => Effect.Effect<A, VideoFailure | WrongArchive>,
    ) =>
    (...input: Input): Promise<A> =>
      Effect.runPromise(method(...input)).catch((failure: VideoFailure | WrongArchive) =>
        Promise.reject(errorOf(failure)),
      );
  /** An ID that is none is a mistake of the program, and it hears so before anything is awaited. */
  const about = <Input extends unknown[], A>(
    method: (id: string, ...input: Input) => Effect.Effect<A, VideoFailure>,
  ) => {
    const ask = promise(method);
    return (id: string, ...input: Input): Promise<A> => {
      if (!isVideoId(id)) throw new Error("This is not the ID of a video.");
      return ask(id, ...input);
    };
  };
  return {
    ...{
      list: promise(client.list),
      create: promise(client.create),
      importSource: promise(client.importSource),
    },
    ...{ read: about(client.read), open: about(client.open), edit: about(client.edit) },
    ...{ cut: about(client.cut), upload: promise(client.upload), media: promise(client.media) },
    ...{ addVoiceover: about(client.addVoiceover), setSubtitles: about(client.setSubtitles) },
    ...{ subtitles: about(client.subtitles), inspect: about(client.inspect), analyze: about(client.analyze) },
    ...{ comments: promise(client.comments), comment: about(client.comment), resolve: about(client.resolve) },
    ...{ history: promise(client.history), revision: about(client.revision), restore: about(client.restore) },
    ...{ render: about(client.render), startRender: about(client.startRender), status: about(client.status) },
    ...{ frame: about(client.frame), download: about(client.download), source: about(client.source) },
  } satisfies { [Name in keyof Client]: Promised<Client[Name]> };
}
