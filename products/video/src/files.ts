/** Bytes that go in or out of a project over HTTP. What fits in JSON is an action instead. */
import {
  type Ask,
  type Handler,
  type No,
  type Refusal,
  recorded,
  traceOf,
} from "@miso-agent-stack/product/effect";
import { type Context, Effect, Schema } from "effect";
import { zipSync } from "fflate";
import type { Actor } from "./actor.ts";
import { revision, title, videoId } from "./cut.ts";
import { Invalid } from "./errors.ts";
import { operationKey } from "./parts.ts";
import { videoProduct } from "./product.ts";
import { denied, downloadFilm, downloadSource, previewFile, uploadMedia } from "./transfer.ts";

type Needs = Effect.Services<
  ReturnType<
    | typeof downloadFilm
    | typeof downloadSource
    | typeof previewFile
    | typeof uploadMedia<never, never>
  >
>;
export interface FileRoute {
  readonly method: "GET" | "POST";
  /** Below `/v1` and `/api`. */
  readonly path: `/videos/:video/${string}`;
  readonly scope: "read" | "write";
  readonly maxBytes?: number;
  /** The operation in OpenAPI, without what follows from the other fields. */
  readonly spec: { readonly operationId: string } & Readonly<Record<string, unknown>>;
  readonly answer: Handler<Needs>;
}
const parameter = (name: string, schema: object, place = "path", required = true) => ({
  ...{ name, in: place, required, schema },
});
const text = { type: "string" };
const video = parameter("video", { type: "string", format: "uuid" });

/** With the length, which the server does not add itself: a browser shows how much of a download is still to come. */
function sent(bytes: Uint8Array, headers: Headers, status = 200) {
  headers.set("content-length", String(bytes.length));
  return new Response(new Uint8Array(bytes), { headers, status });
}
function binary(bytes: Uint8Array, type: string, range: string | undefined) {
  const headers = new Headers({ "content-type": type, "accept-ranges": "bytes" });
  if (!range) return sent(bytes, headers);
  const [, first = "", last = ""] = /^bytes=(\d*)-(\d*)$/.exec(range) ?? [];
  // `bytes=-10` asks for the last 10.
  const from = first
    ? Number(first)
    : last
      ? Math.max(0, bytes.length - Number(last))
      : bytes.length;
  const to = first && last ? Math.min(Number(last), bytes.length - 1) : bytes.length - 1;
  if (from > to)
    return new Response(null, {
      status: 416,
      headers: { "content-range": `bytes */${bytes.length}` },
    });
  headers.set("content-range", `bytes ${from}-${to}/${bytes.length}`);
  return sent(bytes.subarray(from, to + 1), headers, 206);
}
/** A part of the address or the query that has to be right. */
const known = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  given: unknown,
  message: string,
) =>
  Effect.catchTag(
    Schema.decodeUnknownEffect(schema)(given),
    "SchemaError",
    () => new Invalid({ message }),
  );

export const fileRoutes: readonly FileRoute[] = [
  {
    method: "GET",
    path: "/videos/:video/exports/:revision",
    scope: "read",
    spec: {
      operationId: "download_video",
      parameters: [parameter("video", text), parameter("revision", { type: "integer" })],
      responses: { 200: { description: "Private MP4", content: { "video/mp4": {} } } },
    },
    answer: Effect.fnUntraced(function* ({ params, header }) {
      const wrong = "Invalid ID or revision.";
      const id = yield* known(videoId, params.video, wrong);
      const at = yield* known(revision, Number(params.revision), wrong);
      const film = yield* downloadFilm(id, at);
      return binary(film, "video/mp4", header("range"));
    }),
  },
  {
    method: "POST",
    path: "/videos/:video/media",
    scope: "write",
    maxBytes: 32 * 1024 * 1024,
    spec: {
      operationId: "upload_media",
      parameters: [
        video,
        parameter("name", text, "query"),
        parameter("operationKey", { ...text, maxLength: 128 }, "query", false),
      ],
      requestBody: {
        required: true,
        content: { "video/mp4": {}, "audio/mpeg": {}, "audio/wav": {} },
      },
      responses: { 200: { description: "Imported media metadata and asset ID" } },
    },
    answer: Effect.fnUntraced(function* (ask) {
      const file = Effect.gen(function* () {
        const name = yield* known(title, ask.query.name, "Supply a file name.");
        const key = yield* known(
          Schema.UndefinedOr(operationKey),
          ask.query.operationKey,
          "Use an operationKey of 1 to 128 characters.",
        );
        const type = ask.header("content-type") ?? "";
        return { name, type, operationKey: key, bytes: yield* ask.bytes };
      });
      const added = yield* uploadMedia(ask.params.video ?? "", file);
      return Response.json(added);
    }),
  },
  {
    method: "GET",
    path: "/videos/:video/source",
    scope: "read",
    spec: {
      operationId: "download_source",
      parameters: [video],
      responses: {
        200: { description: "HyperFrames project", content: { "application/zip": {} } },
      },
    },
    answer: Effect.fnUntraced(function* ({ params }) {
      const { revision, files } = yield* downloadSource(params.video ?? "");
      const headers = new Headers({
        "content-type": "application/zip",
        "content-disposition": `attachment; filename=video-r${revision}.zip`,
      });
      return sent(zipSync(files, { level: 0 }), headers);
    }),
  },
  {
    method: "GET",
    path: "/videos/:video/files/:file",
    scope: "read",
    spec: {
      operationId: "download_media",
      parameters: [video, parameter("file", text)],
      responses: { 200: { description: "Source media" }, 206: { description: "Byte range" } },
    },
    answer: Effect.fnUntraced(function* ({ params, header }) {
      const file = yield* previewFile(params.video ?? "", params.file);
      if (!file) return new Response("404 Not Found", { status: 404 });
      // Our scripts are small, and are sent whole.
      return binary(
        file.bytes,
        file.type,
        file.type === "text/javascript" ? undefined : header("range"),
      );
    }),
  },
];

/** Who came in, as the routes and the actions need them. */
export interface Entered {
  readonly scopes: readonly string[];
  readonly services: Context.Context<Actor>;
  readonly record?: Parameters<typeof recorded<never, Actor, Refusal, never>>[1]["record"];
}
/** Agent Access hears of it as of an action. */
export const answerFile =
  <R>(
    { scope, spec, answer }: FileRoute,
    by: (ask: Ask) => Effect.Effect<Entered, No, R>,
  ): Handler<R | Exclude<Needs, Actor>> =>
  (ask) =>
    Effect.flatMap(by(ask), (entered) => {
      const about = {
        action: spec.operationId,
        item: Schema.is(videoId)(ask.params.video) ? ask.params.video : undefined,
        trace: traceOf(ask.request),
      };
      const work: ReturnType<typeof answer> = entered.scopes.includes(scope)
        ? answer(ask)
        : Effect.fail(denied());
      return recorded(videoProduct, entered, about, work);
    });
