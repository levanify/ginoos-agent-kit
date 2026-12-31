import { readFileSync } from "node:fs";
import { zipSync } from "fflate";
import type { Context } from "hono";
import { operationKey, type Scope } from "./action.ts";
import { mediaPath, projectFiles, shapeFile, threeFile } from "./composition.ts";
import { invalid, revision, title, videoId } from "./engine.ts";
import { probe } from "./render.ts";
import type { Actor, Store } from "./store.ts";

/** Bytes that go in or out of a project over HTTP. What fits in JSON is an action instead. */
export type FileRoute = {
  method: "GET" | "POST";
  /** Below `/v1` and `/api`. */
  path: string;
  scope: Scope;
  /** The operation in OpenAPI, without what follows from the other fields. */
  spec: { operationId: string } & Record<string, unknown>;
  answer(actor: Actor, video: string, c: Context): Response | Promise<Response>;
};

const parameter = (name: string, schema: object, place = "path", required = true) => ({
  name,
  in: place,
  required,
  schema,
});
const text = { type: "string" };
const video = parameter("video", { type: "string", format: "uuid" });

function binary(bytes: Uint8Array, type: string, range?: string) {
  const headers = new Headers({
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (!range) return new Response(new Uint8Array(bytes), { headers });
  const [, first = "", last = ""] = /^bytes=(\d*)-(\d*)$/.exec(range) ?? [];
  // `bytes=-10` asks for the last 10.
  const from = first ? Number(first) : last ? Math.max(0, bytes.length - Number(last)) : bytes.length;
  const to = first && last ? Math.min(Number(last), bytes.length - 1) : bytes.length - 1;
  if (from > to)
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + bytes.length } });
  headers.set("Content-Range", `bytes ${from}-${to}/${bytes.length}`);
  return new Response(new Uint8Array(bytes.subarray(from, to + 1)), { headers, status: 206 });
}

export function fileRoutes(store: Store): FileRoute[] {
  return [
    {
      method: "GET",
      path: "/videos/:video/exports/:revision",
      scope: "read",
      spec: {
        operationId: "download_video",
        parameters: [parameter("video", text), parameter("revision", { type: "integer" })],
        responses: { 200: { description: "Private MP4", content: { "video/mp4": {} } } },
      },
      async answer(actor, video, c) {
        const id = videoId.safeParse(video);
        const at = revision.safeParse(Number(c.req.param("revision")));
        if (!id.success || !at.success) invalid("Invalid ID or revision.");
        return binary(await store.video(actor, id.data, at.data), "video/mp4", c.req.header("Range"));
      },
    },
    {
      method: "POST",
      path: "/videos/:video/media",
      scope: "write",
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
      async answer(actor, video, c) {
        await store.access(actor, video, "editor"); // Before the work of reading the file.
        const name = title.safeParse(c.req.query("name"));
        if (!name.success) invalid("Supply a file name.");
        const key = operationKey.safeParse(c.req.query("operationKey"));
        if (!key.success) invalid("Use an operationKey of 1 to 128 characters.");
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const media = await probe(bytes, name.data, c.req.header("Content-Type") ?? "");
        return c.json(await store.add(actor, video, media, bytes, key.data));
      },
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
      async answer(actor, video, c) {
        const cut = await store.read(actor, video);
        const files = await projectFiles(cut, await store.assets(actor, video), (id) =>
          store.asset(actor, video, id),
        );
        return c.body(new Uint8Array(zipSync(files, { level: 0 })), 200, {
          "Content-Type": "application/zip",
          "Content-Disposition": "attachment; filename=video-r" + cut.revision + ".zip",
        });
      },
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
      async answer(actor, video, c) {
        const media = await store.assets(actor, video);
        const name = c.req.param("file");
        if (name === "shape.js" || name === "three.core.js")
          return c.body(readFileSync(name === "shape.js" ? shapeFile : threeFile, "utf8"), 200, {
            "Content-Type": "text/javascript",
          });
        const m = media.find((item) => mediaPath(item) === name);
        if (!m) return c.notFound();
        return binary(await store.asset(actor, video, m.id), m.type, c.req.header("Range"));
      },
    },
  ];
}
