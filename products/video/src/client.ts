import { z } from "zod";
import { cut, media, operation, revision, summary, video, videoId } from "./engine.ts";
export type { Scene, Video, Media, Cut } from "./engine.ts";

const listing = z.object({ videos: z.array(summary) });
const exported = z.object({
  video: videoId,
  revision,
  url: z.url(),
  type: z.literal("video/mp4"),
  bytes: z.int().positive(),
});
const comment = z.object({
  id: videoId,
  author: z.string(),
  body: z.string(),
  at: z.number(),
  revision,
  resolved: z.number().optional(),
  created: z.string().optional(),
});
const history = z.object({
  versions: z.array(z.object({ revision, author: z.string(), updated: z.string() })),
});
type Edit = Partial<z.input<typeof cut>>;
export class VideoError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function createClient(options: { origin: string; token: string; fetch?: typeof fetch }) {
  const base = new URL(options.origin).origin + "/v1/videos";
  const send = options.fetch ?? fetch;
  const path = (id: string) => "/" + videoId.parse(id);
  async function request(suffix: string, body?: object, type = "application/json") {
    const response = await send(base + suffix, {
      method: body ? "POST" : "GET",
      redirect: "error",
      headers: { Authorization: "Bearer " + options.token, ...(body && { "Content-Type": type }) },
      body: body instanceof Uint8Array ? new Uint8Array(body) : body && JSON.stringify(body),
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      throw new VideoError(response.status, failure?.error?.message ?? response.statusText);
    }
    return response;
  }
  async function json<T extends z.ZodType>(schema: T, suffix: string, body?: object): Promise<z.output<T>> {
    const response = await request(suffix, body);
    return schema.parse(await response.json());
  }
  async function bytes(suffix: string) {
    return new Uint8Array(await (await request(suffix)).arrayBuffer());
  }
  return {
    async list(text = "") {
      return (await json(listing, "?text=" + encodeURIComponent(text))).videos;
    },
    create: (input: Edit = {}) => json(video, "", input),
    read: (id: string) => json(video, path(id)),
    open: (id: string) =>
      json(
        z.object({
          project: video,
          media: z.array(media),
          comments: z.array(comment),
          role: z.string(),
          url: z.url(),
        }),
        path(id) + "/open",
      ),
    edit: (id: string, input: Edit & { revision: number }) => json(video, path(id) + "/edits", input),
    cut: (id: string, revision: number, operations: z.input<typeof operation>[]) =>
      json(video, path(id) + "/cuts", { revision, operations }),
    async upload(id: string, name: string, type: z.output<typeof media>["type"], data: Uint8Array) {
      return media.parse(
        await (await request(path(id) + "/media?name=" + encodeURIComponent(name), data, type)).json(),
      );
    },
    async media(id: string) {
      return (await json(z.object({ media: z.array(media) }), path(id) + "/media")).media;
    },
    async comments(id: string) {
      return (await json(z.object({ comments: z.array(comment) }), path(id) + "/comments")).comments;
    },
    comment: (id: string, revision: number, at: number, body: string) =>
      json(comment, path(id) + "/comments", { revision, at, body }),
    resolve: (id: string, comment: string, resolved = true) =>
      json(z.object({ id: videoId, resolved: z.boolean() }), path(id) + "/resolve", { comment, resolved }),
    async history(id: string) {
      return (await json(history, path(id) + "/history")).versions;
    },
    revision: (id: string, revision: number) => json(video, path(id) + "/revision", { revision }),
    restore: (id: string, revision: number, from: number) =>
      json(video, path(id) + "/restore", { revision, from }),
    render: (id: string, revision: number) => json(exported, path(id) + "/render", { revision }),
    startRender: (id: string, rev: number) =>
      json(z.object({ revision, status: z.literal("rendering") }), path(id) + "/jobs", { revision: rev }),
    status: (id: string) =>
      json(
        z.object({
          revision,
          status: z.enum(["unrendered", "rendering", "ready", "failed"]),
          url: z.url().nullable(),
        }),
        path(id) + "/status",
      ),
    frame: (id: string, revision: number, at: number) =>
      json(z.object({ image: z.string() }), path(id) + "/frame", { revision, at }),
    download: (id: string, rev: number) => bytes(path(id) + "/exports/" + revision.parse(rev)),
    source: (id: string) => bytes(path(id) + "/source"),
  };
}
