/** Video for another program, over HTTP. */
import { reading } from "@miso-agent-stack/product/effect";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import { strFromU8, unzipSync } from "fflate";
import {
  afterCut,
  comment,
  type cut,
  media,
  type operation,
  revision,
  savedVersion,
  type soundtrack,
  summary,
  video,
  videoId,
} from "./cut.ts";

/** The server said no. `status` is that of HTTP. */
export class VideoRefused extends Schema.TaggedError<
  VideoRefused,
  { readonly brand: unique symbol }
>()("VideoRefused", {
  status: Schema.Finite,
  message: Schema.String,
}) {}
/** There was no answer, or none of Video. It is not known whether a change was saved. */
export class VideoUnreachable extends Schema.TaggedError<
  VideoUnreachable,
  { readonly brand: unique symbol }
>()("VideoUnreachable", {
  cause: Schema.Defect(),
}) {}
/** This is no ID of a project, or no revision. Nothing was sent. */
export class WrongAddress extends Schema.TaggedError<
  WrongAddress,
  { readonly brand: unique symbol }
>()("WrongAddress", {
  message: Schema.String,
}) {}
export class WrongArchive extends Schema.TaggedError<
  WrongArchive,
  { readonly brand: unique symbol }
>()("WrongArchive", {
  message: Schema.String,
}) {}
export type VideoFailure = VideoRefused | VideoUnreachable | WrongAddress;

export type Edit = Partial<typeof cut.Encoded>;
export type Clip = Omit<typeof soundtrack.Encoded, "kind">;
export interface AnalysisSettings {
  threshold?: number;
  pause?: number;
  margin?: number;
  offset?: number;
}
export interface ClientOptions {
  readonly origin: string;
  /** Read for every request, so that a program can renew it here or give it with a getter. */
  readonly token: string | Redacted.Redacted;
  readonly fetch?: typeof fetch;
}

const number = Schema.Finite;
const answers = {
  opened: Schema.Struct({
    project: video,
    media: Schema.Array(media),
    comments: Schema.Array(comment),
    role: Schema.String,
    url: Schema.String,
  }),
  analysis: Schema.Struct({
    ...{ asset: videoId, offset: number, end: number, sceneChanges: Schema.Array(number) },
    gaps: Schema.Array(Schema.Struct({ start: number, end: number })),
    keep: Schema.Array(Schema.Struct({ trim: number, seconds: number })),
    ...{ meanDb: Schema.NullOr(Schema.String), peakDb: Schema.NullOr(Schema.String) },
  }),
  film: Schema.Struct({
    ...{ video: videoId, revision, url: Schema.String, type: Schema.Literal("video/mp4") },
    bytes: number,
  }),
  status: Schema.Struct({
    revision,
    status: Schema.Literals(["unrendered", "rendering", "ready", "failed"]),
    url: Schema.NullOr(Schema.String),
    studio: Schema.optional(Schema.String),
  }),
  image: Schema.Struct({ image: Schema.String }),
};
const Failure = Schema.Struct({ error: Schema.Struct({ message: Schema.String }) });
export const isVideoId = Schema.is(videoId);
export const isRevision = Schema.is(revision);
const wrongId = () => new WrongAddress({ message: "This is not the ID of a video." });

/** Every method asks the server that `origin` names, and no other. */
export function makeVideoClient(options: ClientOptions) {
  const base = `${new URL(options.origin).origin}/v1/videos`;
  const send = options.fetch ?? fetch;
  const bearer = () => {
    const { token } = options;
    return `Bearer ${Redacted.isRedacted(token) ? Redacted.value(token) : token}`;
  };
  const promised = <A>(work: (signal: AbortSignal) => Promise<A>) =>
    Effect.tryPromise({ try: work, catch: (cause) => new VideoUnreachable({ cause }) });
  const jsonOf = (response: Response) => promised((): Promise<unknown> => response.json());

  const request = Effect.fnUntraced(function* (
    address: string,
    body?: object,
    type: string = "application/json",
  ) {
    const response = yield* promised((signal) =>
      send(address, {
        method: body ? "POST" : "GET",
        redirect: "error",
        headers: {
          Authorization: bearer(),
          ...(body && { "Content-Type": type }),
        },
        body:
          body instanceof Uint8Array ? new Uint8Array(body) : body ? JSON.stringify(body) : null,
        signal,
      }),
    );
    if (response.ok) return response;
    const said = yield* jsonOf(response).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Failure)),
      // A server in between can answer anything.
      Effect.catchTags({
        VideoUnreachable: () => Effect.undefined,
        SchemaError: () => Effect.undefined,
      }),
    );
    const message = said?.error.message ?? response.statusText;
    return yield* new VideoRefused({ status: response.status, message });
  });
  const answerOf = <S extends Schema.ConstraintDecoder<unknown>>(schema: S, response: Response) =>
    jsonOf(response).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.catchTag("SchemaError", (cause) => Effect.fail(new VideoUnreachable({ cause }))),
    );
  const json = <S extends Schema.ConstraintDecoder<unknown>>(
    schema: S,
    suffix = "",
    body?: object,
  ) => Effect.flatMap(request(base + suffix, body), (response) => answerOf(schema, response));
  /** Below one project. An address that is no project is never asked for. */
  const of = (id: string, rest = "") =>
    isVideoId(id) ? Effect.succeed(`/${id}${rest}`) : Effect.fail(wrongId());
  const ask = <S extends Schema.ConstraintDecoder<unknown>>(
    schema: S,
    id: string,
    rest?: string,
    body?: object,
  ) => Effect.flatMap(of(id, rest), (suffix) => json(schema, suffix, body));
  const list = <S extends Schema.ConstraintDecoder<unknown>>(one: S) => Schema.Array(one);
  const bytes = Effect.fnUntraced(function* (id: string, rest: string) {
    const response = yield* request(base + (yield* of(id, rest)));
    const body = yield* promised(() => response.arrayBuffer());
    return new Uint8Array(body);
  });

  const client = {
    list: (text = "") =>
      Effect.map(
        json(Schema.Struct({ videos: list(summary) }), `?text=${encodeURIComponent(text)}`),
        ({ videos }) => videos,
      ),
    create: (input: Edit = {}) => json(video, "", input),
    read: (id: string) => ask(video, id),
    open: (id: string) => ask(answers.opened, id, "/open"),
    edit: (id: string, input: Edit & { readonly revision: number }) =>
      ask(video, id, "/edits", input),
    cut: (id: string, revision: number, operations: readonly (typeof operation.Encoded)[]) =>
      ask(afterCut, id, "/cuts", { revision, operations }),
    upload: Effect.fnUntraced(function* (
      id: string,
      name: string,
      type: (typeof media.Type)["type"],
      data: Uint8Array,
    ) {
      const suffix = yield* of(id, `/media?name=${encodeURIComponent(name)}`);
      const response = yield* request(base + suffix, data, type);
      return yield* answerOf(media, response);
    }),
    media: (id: string) =>
      Effect.map(ask(Schema.Struct({ media: list(media) }), id, "/media"), ({ media }) => media),
    addVoiceover: (id: string, revision: number, clip: Clip) =>
      ask(video, id, "/voiceover", { revision, ...clip }),
    setSubtitles: (id: string, revision: number, text: string) =>
      ask(video, id, "/subtitles", { revision, text }),
    subtitles: (id: string, format: "srt" | "vtt" = "srt") =>
      ask(Schema.Struct({ revision, text: Schema.String }), id, `/subtitles?format=${format}`),
    inspect: (id: string, asset: string, at: number) =>
      ask(answers.image, id, "/inspect", { asset, at }),
    analyze: (id: string, asset: string, settings: AnalysisSettings = {}) =>
      ask(answers.analysis, id, "/analyze", { asset, ...settings }),
    comments: (id: string) =>
      Effect.map(
        ask(Schema.Struct({ comments: list(comment) }), id, "/comments"),
        ({ comments }) => comments,
      ),
    comment: (id: string, revision: number, at: number, body: string) =>
      ask(comment, id, "/comments", { revision, at, body }),
    resolve: (id: string, comment: string, resolved = true) =>
      ask(Schema.Struct({ id: videoId, resolved: Schema.Boolean }), id, "/resolve", {
        comment,
        resolved,
      }),
    history: (id: string) =>
      Effect.map(
        ask(Schema.Struct({ versions: list(savedVersion) }), id, "/history"),
        ({ versions }) => versions,
      ),
    revision: (id: string, revision: number) => ask(video, id, "/revision", { revision }),
    restore: (id: string, revision: number, from: number) =>
      ask(video, id, "/restore", { revision, from }),
    render: (id: string, revision: number) => ask(answers.film, id, "/render", { revision }),
    startRender: (id: string, rev: number) =>
      ask(Schema.Struct({ revision, status: Schema.Literal("rendering") }), id, "/jobs", {
        revision: rev,
      }),
    status: (id: string) => ask(answers.status, id, "/status"),
    frame: (id: string, revision: number, at: number) =>
      ask(answers.image, id, "/frame", { revision, at }),
    download: (id: string, rev: number) =>
      isRevision(rev)
        ? bytes(id, `/exports/${rev}`)
        : Effect.fail(new WrongAddress({ message: "This is not a revision." })),
    source: (id: string) => bytes(id, "/source"),
  };
  return { ...client, importSource: (zip: Uint8Array) => importSource(client, zip) };
}

const MiB = 1024 * 1024;
/** Takes only the timeline and the media. The HTML and JavaScript of an archive are never read. */
const unzip = Effect.fnUntraced(function* (zip: Uint8Array) {
  if (zip.byteLength > 270 * MiB)
    return yield* new WrongArchive({ message: "Archive is too large." });
  let total = 0;
  let isTooLarge = false;
  const files = yield* Effect.try({
    try: () =>
      unzipSync(zip, {
        filter(file) {
          const isTimeline = file.name === "timeline.json";
          if (!isTimeline && !/^[a-f0-9-]{36}\.(mp4|mp3|wav)$/.test(file.name)) return false;
          total += file.originalSize;
          isTooLarge ||= file.originalSize > (isTimeline ? 1 : 32) * MiB || total > 257 * MiB;
          return !isTooLarge;
        },
      }),
    catch: (error) =>
      new WrongArchive({ message: error instanceof Error ? error.message : "It is no ZIP." }),
  });
  if (isTooLarge) return yield* new WrongArchive({ message: "Source exceeds project limits." });
  return files;
});
const Timeline = Schema.fromJsonString(video);

/** Makes a new project of an archive. Only of one that you trust. */
const importSource = Effect.fnUntraced(function* (
  client: Pick<ReturnType<typeof makeVideoClient>, "upload" | "create" | "edit">,
  zip: Uint8Array,
) {
  const files = yield* unzip(zip);
  const timeline = files["timeline.json"];
  if (!timeline) return yield* new WrongArchive({ message: "Missing timeline.json" });
  const { title, scenes, overlays, audio, subtitles } = yield* Effect.mapError(
    Schema.decodeEffect(Timeline)(strFromU8(timeline), reading),
    ({ message }) => new WrongArchive({ message }),
  );
  const used = [...scenes, ...overlays, ...audio].flatMap((clip) =>
    "asset" in clip ? [clip.asset] : [],
  );
  const sources = new Map<string, readonly [name: string, bytes: Uint8Array]>();
  for (const asset of used) {
    const found = Object.entries(files).find(([name]) => name.startsWith(`${asset}.`));
    if (!found) return yield* new WrongArchive({ message: `Missing source file for ${asset}` });
    sources.set(asset, found);
  }
  const { id, revision } = yield* client.create({ title });
  const ids = new Map<string, string>();
  for (const [asset, [name, bytes]] of sources) {
    const type = name.endsWith(".mp4")
      ? "video/mp4"
      : name.endsWith(".wav")
        ? "audio/wav"
        : "audio/mpeg";
    ids.set(asset, (yield* client.upload(id, name, type, bytes)).id);
  }
  const moved = <C extends object>(clip: C): C =>
    "asset" in clip && typeof clip.asset === "string"
      ? { ...clip, asset: ids.get(clip.asset) ?? clip.asset }
      : clip;
  return yield* client.edit(id, {
    ...{ revision, subtitles },
    ...{ scenes: scenes.map(moved), overlays: overlays.map(moved), audio: audio.map(moved) },
  });
});

export class VideoClient extends Context.Service<VideoClient, ReturnType<typeof makeVideoClient>>()(
  "@agent-video/sdk/calls/VideoClient",
) {
  // oxlint-disable-next-line effecttsgo/no-static-layer-on-service -- 0.5.1 has this name. It goes with the next big version.
  static readonly layer = (options: ClientOptions) =>
    Layer.sync(VideoClient, () => makeVideoClient(options));
}
