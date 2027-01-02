/** What programs without Effect call. They get values, promises, and errors that they can catch. */
import {
  explain,
  isRefusal,
  problemText,
  reading,
  sayRefusal,
} from "@miso-agent-stack/product/effect";
import { Effect, Result, Schema } from "effect";
import {
  type ClientOptions,
  isRevision,
  isVideoId,
  makeVideoClient,
  type VideoFailure,
  type WrongArchive,
} from "./calls.ts";
import type * as cuts from "./cut.ts";
import * as parts from "./cut.ts";
import { changed as revisionChanged } from "./errors.ts";
import { cutUp, fits } from "./timeline.ts";

/** A value as programs get it: theirs, so that they may change it. */
export type Plain<T> = T extends Uint8Array
  ? T
  : T extends readonly (infer Each)[]
    ? Plain<Each>[]
    : T extends object
      ? { -readonly [Name in keyof T]: Plain<T[Name]> }
      : T;
export type Cut = Plain<cuts.Cut>;
export type Media = Plain<cuts.Media>;
export type Scene = Plain<cuts.Scene>;
export type Video = Plain<cuts.Video>;
type Misplaced = Plain<cuts.Misplaced>;
/** Only the type changes. Give it what nobody else holds. */
export function plain<T>(value: T): Plain<T>;
export function plain(value: unknown) {
  return value;
}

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
  isRefusal(error) ? new Refusal(error.status, error.code, sayRefusal(error)) : error;

export const changed = () => {
  const { status, code, message } = revisionChanged();
  return new Refusal(status, code, message);
};
export function invalid(reason: string): never {
  throw new Refusal(400, "invalid", reason);
}
const resultOf = <A, E>(result: Result.Result<A, E>): A => Result.getOrThrowWith(result, refusalOf);

/** What a cut is made of, for programs that check something themselves. `src/effect.ts` has the schemas. */
export interface Checker<T> {
  /** Gives the value with its defaults. Throws a `Refusal` with the code `invalid`. */
  parse(value: unknown): T;
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: Refusal };
}
function checker<T>(schema: Schema.Codec<T, unknown>): Checker<Plain<T>> {
  const read = Schema.decodeUnknownResult(schema, reading);
  const safeParse: Checker<Plain<T>>["safeParse"] = (value) =>
    Result.match(read(value), {
      onSuccess: (data) => ({ success: true, data: plain(data) }),
      onFailure: (error) => ({
        ...{ success: false, error: new Refusal(400, "invalid", problemText(explain(error))) },
      }),
    });
  const parse = (value: unknown) => {
    const result = safeParse(value);
    if (!result.success) throw result.error;
    return result.data;
  };
  return { parse, safeParse };
}
export const videoId = checker(parts.videoId);
export const revision = checker(parts.revision);
export const title = checker(parts.title);
export const scene = checker(parts.scene);
export const soundtrack = checker(parts.soundtrack);
export const overlay = checker(parts.overlay);
export const timeline = checker(parts.timeline);
export const cue = checker(parts.cue);
export const tracks = {
  subtitles: checker(parts.tracks.subtitles),
  scenes: timeline,
  audio: checker(parts.tracks.audio),
  overlays: checker(parts.tracks.overlays),
};
export const cut = checker(parts.cut);
export const video = checker(parts.video);
export const summary = checker(parts.summary);
export const media = checker(parts.media);
export const comment = checker(parts.comment);
export const savedVersion = checker(parts.savedVersion);
export const operation = checker(parts.operation);
export const afterCut = checker(parts.afterCut);

export const validateCut = (cut: cuts.Cut, assets: readonly cuts.Media[]): void =>
  resultOf(fits(cut, assets));
export const applyOperations = (input: cuts.Video, operations: readonly cuts.Operation[]): Video =>
  plain(resultOf(cutUp(input, operations)).cut);
/** The clips that the operations left out of place. */
export const misplaced = (input: cuts.Cut, operations: readonly cuts.Operation[]): Misplaced[] =>
  plain(resultOf(cutUp(input, operations)).misplaced);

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
  ? (...input: Input) => Promise<Plain<A>>
  : never;
/** Video for another program, over HTTP. The token goes only to this origin. */
export function createClient(options: Omit<ClientOptions, "token"> & { readonly token: string }) {
  const client = makeVideoClient(options);
  const promise =
    <Input extends unknown[], A>(
      method: (...input: Input) => Effect.Effect<A, VideoFailure | WrongArchive>,
    ) =>
    (...input: Input): Promise<Plain<A>> =>
      Effect.runPromise(Effect.map(method(...input), (answer) => plain(answer))).catch(
        (failure: VideoFailure | WrongArchive) => Promise.reject(errorOf(failure)),
      );
  /** An ID that is none is a mistake of the program, and it hears so before anything is awaited. */
  const about = <Input extends unknown[], A>(
    method: (id: string, ...input: Input) => Effect.Effect<A, VideoFailure>,
  ) => {
    const ask = promise(method);
    return (id: string, ...input: Input): Promise<Plain<A>> => {
      if (!isVideoId(id)) throw new Error("This is not the ID of a video.");
      return ask(id, ...input);
    };
  };
  const film = about(client.download);
  const download: typeof film = (id, rev) => {
    if (isVideoId(id) && !isRevision(rev)) throw new Error("This is not a revision.");
    return film(id, rev);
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
    ...{
      subtitles: about(client.subtitles),
      inspect: about(client.inspect),
      analyze: about(client.analyze),
    },
    ...{
      comments: promise(client.comments),
      comment: about(client.comment),
      resolve: about(client.resolve),
    },
    ...{
      history: promise(client.history),
      revision: about(client.revision),
      restore: about(client.restore),
    },
    ...{
      render: about(client.render),
      startRender: about(client.startRender),
      status: about(client.status),
    },
    ...{ frame: about(client.frame), download, source: about(client.source) },
  } satisfies { [Name in keyof Client]: Promised<Client[Name]> };
}
