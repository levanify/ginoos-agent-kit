import { strFromU8, unzipSync } from "fflate";
import { z } from "zod";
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
} from "./engine.ts";

export type { Cut, Media, Scene, Video } from "./engine.ts";

const listing = z.object({ videos: z.array(summary) });
const exported = z.object({
  video: videoId,
  revision,
  url: z.url(),
  type: z.literal("video/mp4"),
  bytes: z.int().positive(),
});
const history = z.object({ versions: z.array(savedVersion) });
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
      body: body instanceof Uint8Array ? new Uint8Array(body) : body ? JSON.stringify(body) : null,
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
  const thisClient = {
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
      json(afterCut, path(id) + "/cuts", { revision, operations }),
    async upload(id: string, name: string, type: z.output<typeof media>["type"], data: Uint8Array) {
      return media.parse(
        await (await request(path(id) + "/media?name=" + encodeURIComponent(name), data, type)).json(),
      );
    },
    async media(id: string) {
      return (await json(z.object({ media: z.array(media) }), path(id) + "/media")).media;
    },
    addVoiceover: (id: string, revision: number, clip: Omit<z.input<typeof soundtrack>, "kind">) =>
      json(video, path(id) + "/voiceover", { revision, ...clip }),
    setSubtitles: (id: string, revision: number, text: string) =>
      json(video, path(id) + "/subtitles", { revision, text }),
    subtitles: (id: string, format: "srt" | "vtt" = "srt") =>
      json(z.object({ revision, text: z.string() }), path(id) + "/subtitles?format=" + format),
    inspect: (id: string, asset: string, at: number) =>
      json(z.object({ image: z.string() }), path(id) + "/inspect", { asset, at }),
    analyze: (
      id: string,
      asset: string,
      settings: { threshold?: number; pause?: number; margin?: number; offset?: number } = {},
    ) =>
      json(
        z.object({
          asset: videoId,
          offset: z.number(),
          end: z.number(),
          sceneChanges: z.array(z.number()),
          gaps: z.array(z.object({ start: z.number(), end: z.number() })),
          keep: z.array(z.object({ trim: z.number(), seconds: z.number() })),
          meanDb: z.string().nullable(),
          peakDb: z.string().nullable(),
        }),
        path(id) + "/analyze",
        { asset, ...settings },
      ),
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
          studio: z.url().optional(),
        }),
        path(id) + "/status",
      ),
    frame: (id: string, revision: number, at: number) =>
      json(z.object({ image: z.string() }), path(id) + "/frame", { revision, at }),
    download: (id: string, rev: number) => bytes(path(id) + "/exports/" + revision.parse(rev)),
    source: (id: string) => bytes(path(id) + "/source"),
    importSource: (zip: Uint8Array): Promise<z.output<typeof video>> => importSource(thisClient, zip),
  };
  return thisClient;
}

// Only import a trusted Agent Video archive. Never execute or extract its HTML or JavaScript.
async function importSource(
  client: Pick<ReturnType<typeof createClient>, "upload" | "create" | "edit">,
  zip: Uint8Array,
): Promise<z.output<typeof video>> {
  if (zip.byteLength > 270 * 1024 * 1024) throw Error("Archive is too large.");
  let total = 0;
  const files = unzipSync(zip, {
    filter(file) {
      const timeline = file.name === "timeline.json";
      if (!timeline && !/^[a-f0-9-]{36}\.(mp4|mp3|wav)$/.test(file.name)) return false;
      total += file.originalSize;
      if (file.originalSize > (timeline ? 1 : 32) * 1024 * 1024 || total > 257 * 1024 * 1024)
        throw Error("Source exceeds project limits.");
      return true;
    },
  });
  if (!files["timeline.json"]) throw Error("Missing timeline.json");
  const { title, scenes, overlays, audio, subtitles } = video.parse(
    JSON.parse(strFromU8(files["timeline.json"])),
  );
  const tracks = [...scenes, ...overlays, ...audio];
  const sources = new Map<string, { name: string; bytes: Uint8Array }>();
  for (const clip of tracks)
    if ("asset" in clip) {
      const [name, bytes] = Object.entries(files).find(([name]) => name.startsWith(clip.asset + ".")) ?? [];
      if (!name || !bytes) throw Error("Missing source file for " + clip.asset);
      sources.set(clip.asset, { name, bytes });
    }
  const { id, revision } = await client.create({ title });
  const ids = new Map<string, string>();
  for (const [asset, { name, bytes }] of sources) {
    const type = name.endsWith(".mp4") ? "video/mp4" : name.endsWith(".wav") ? "audio/wav" : "audio/mpeg";
    ids.set(asset, (await client.upload(id, name, type, bytes)).id);
  }
  for (const clip of tracks) if ("asset" in clip) clip.asset = ids.get(clip.asset) ?? clip.asset;
  return client.edit(id, { revision, scenes, overlays, audio, subtitles });
}
