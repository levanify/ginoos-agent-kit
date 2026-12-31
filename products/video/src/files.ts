/** Bytes that go in or out of a project over HTTP. What fits in JSON is an action instead. */
import { type Ask, type Handler, type No, type Refusal, recorded, traceOf } from "@agent-kit/product/effect";
import { type Context, Effect, Schema } from "effect";
import { zipSync } from "fflate";
import { operationKey } from "./actions.ts";
import { Actor } from "./actor.ts";
import { mediaPath } from "./composition.ts";
import { revision, title, videoId } from "./cut.ts";
import { Invalid, NotAllowed, type ToolFailed } from "./errors.ts";
import { projectFiles, shapeFile, threeFile } from "./film.ts";
import { probe } from "./media.ts";
import { videoProduct } from "./product.ts";
import { read } from "./programs.ts";
import { Renders } from "./renders.ts";
import { Store } from "./store.ts";

type Needs = Actor | Store | Renders;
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
export const denied = () => new NotAllowed({ message: "This connection cannot perform this action." });
/** Our own files are missing or broken. That is nothing that a caller can do something about. */
export const ours = (error: ToolFailed) => Effect.die(error);

const parameter = (name: string, schema: object, place = "path", required = true) => ({
  ...{ name, in: place, required, schema },
});
const text = { type: "string" };
const video = parameter("video", { type: "string", format: "uuid" });

const own = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);
function binary(bytes: Uint8Array, type: string, range: string | undefined) {
  const headers = new Headers({ "content-type": type, "accept-ranges": "bytes" });
  if (range === undefined) return new Response(own(bytes), { headers });
  const [, first = "", last = ""] = /^bytes=(\d*)-(\d*)$/.exec(range) ?? [];
  // `bytes=-10` asks for the last 10.
  const from = first ? Number(first) : last ? Math.max(0, bytes.length - Number(last)) : bytes.length;
  const to = first && last ? Math.min(Number(last), bytes.length - 1) : bytes.length - 1;
  if (from > to)
    return new Response(null, { status: 416, headers: { "content-range": `bytes */${bytes.length}` } });
  headers.set("content-range", `bytes ${from}-${to}/${bytes.length}`);
  return new Response(own(bytes.subarray(from, to + 1)), { headers, status: 206 });
}
const script = (bytes: Uint8Array) =>
  new Response(own(bytes), { headers: { "content-type": "text/javascript" } });
/** A part of the address or the query that has to be right. */
const known = <S extends Schema.ConstraintDecoder<unknown>>(schema: S, given: unknown, message: string) =>
  Effect.mapError(Schema.decodeUnknownEffect(schema)(given), () => new Invalid({ message }));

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
      return binary(yield* (yield* Renders).film(yield* Actor, id, at), "video/mp4", header("range"));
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
      requestBody: { required: true, content: { "video/mp4": {}, "audio/mpeg": {}, "audio/wav": {} } },
      responses: { 200: { description: "Imported media metadata and asset ID" } },
    },
    answer: Effect.fnUntraced(function* (ask) {
      const store = yield* Store;
      const who = yield* Actor;
      const { video = "" } = ask.params;
      yield* store.access(who, video, "editor"); // Before the work of reading the file.
      const name = yield* known(title, ask.query.name, "Supply a file name.");
      const key = yield* known(
        Schema.UndefinedOr(operationKey),
        ask.query.operationKey,
        "Use an operationKey of 1 to 128 characters.",
      );
      const bytes = yield* ask.bytes;
      const media = yield* probe(bytes, name, ask.header("content-type") ?? "");
      return Response.json(yield* store.add(who, video, media, bytes, key));
    }),
  },
  {
    method: "GET",
    path: "/videos/:video/source",
    scope: "read",
    spec: {
      operationId: "download_source",
      parameters: [video],
      responses: { 200: { description: "HyperFrames project", content: { "application/zip": {} } } },
    },
    answer: Effect.fnUntraced(function* ({ params }) {
      const store = yield* Store;
      const who = yield* Actor;
      const { video = "" } = params;
      const cut = yield* store.read(who, video);
      const media = yield* store.assets(who, video);
      const files = yield* projectFiles(cut, media, (id) => store.asset(who, video, id));
      return new Response(own(zipSync(files, { level: 0 })), {
        headers: {
          "content-type": "application/zip",
          "content-disposition": `attachment; filename=video-r${cut.revision}.zip`,
        },
      });
    }, Effect.catchTag("ToolFailed", ours)),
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
      const store = yield* Store;
      const who = yield* Actor;
      const { video = "", file } = params;
      const media = yield* store.assets(who, video);
      if (file === "shape.js") return script(yield* read(shapeFile));
      if (file === "three.core.js") return script(yield* read(threeFile));
      const found = media.find((item) => mediaPath(item) === file);
      if (!found) return new Response("404 Not Found", { status: 404 });
      return binary(yield* store.asset(who, video, found.id), found.type, header("range"));
    }, Effect.catchTag("ToolFailed", ours)),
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
  <R>({ scope, spec, answer }: FileRoute, by: (ask: Ask) => Effect.Effect<Entered, No, R>): Handler<
    R | Exclude<Needs, Actor>
  > =>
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
