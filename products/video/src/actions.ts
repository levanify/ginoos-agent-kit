import { z } from "zod";
import {
  applyOperations,
  changed,
  invalid,
  operation,
  Refusal,
  revision,
  title,
  soundtrack,
  tracks,
  videoId,
  type Video,
  type Media,
} from "./engine.ts";
import type { Actor, Store } from "./store.ts";
import { parseCaptions, serializeCaptions } from "./subtitles.ts";
import { analyze } from "./analysis.ts";
import { frame, probe } from "./render.ts";
export type Renderer = (
  video: Video,
  media: Media[],
  asset: (id: string) => Uint8Array,
) => Promise<Uint8Array>;
export type Result = { data: object; items?: object[]; image?: string };
export type Action = {
  name: string;
  method: "GET" | "POST";
  path: string;
  description: string;
  input: z.ZodObject;
  kit: {
    actionVersion?: number;
    retry?: string;
    reference?: string[];
    v: 1;
    scope: "read" | "write";
    home?: { search: string };
    start?: string;
    panel?: boolean;
  };
  run: (actor: Actor, input: unknown) => Promise<Result>;
};
// Only panel callbacks get unprefixed aliases in Kit's shared tool namespace.
const panelCalls = new Set([
  "open_video",
  "cut_video",
  "comment_video",
  "start_render",
  "render_status",
  "inspect_frame",
]);
function action<S extends z.ZodObject>(
  name: string,
  path: string,
  description: string,
  input: S,
  scope: "read" | "write",
  execute: (a: Actor, params: z.output<S>) => Result | Promise<Result>,
  kit: Partial<Action["kit"]> = {},
  method: Action["method"] = scope === "read" ? "GET" : "POST",
): Action {
  return {
    name,
    path,
    description,
    input,
    method,
    kit: { v: 1, scope, panel: panelCalls.has(name), ...kit },
    async run(actor, given) {
      if (!actor.scopes.includes(scope))
        throw new Refusal(403, "not_allowed", "This connection needs " + scope + " access.");
      const params = input.safeParse(given);
      if (!params.success) invalid(z.prettifyError(params.error));
      return execute(actor, params.data);
    },
  };
}
const operationKey = z.string().min(1).max(128).optional();
const id = { video: videoId },
  target = { ...id, revision };
const ready = {
  video: videoId,
  revision,
  title: title.optional(),
  subtitles: tracks.subtitles.unwrap().optional(),
  scenes: tracks.scenes.optional(),
  audio: tracks.audio.unwrap().optional(),
  overlays: tracks.overlays.unwrap().optional(),
};
export function actions(store: Store, render: Renderer, origin: string) {
  const link = (video: string, revision: number) => `${origin}/v1/videos/${video}/exports/${revision}`;
  function current(a: Actor, p: { video: string; revision: number }) {
    const v = store.read(a, p.video, "editor");
    if (v.revision !== p.revision) throw changed();
    return v;
  }
  async function encode(a: Actor, v: Video, job = store.begin(a, v.id, v.revision)) {
    const heartbeat = setInterval(() => store.renew(job), 15000);
    heartbeat.unref();
    try {
      const bytes = await render(v, store.assets(a, v.id), (asset) => store.asset(a, v.id, asset));
      store.save(a, v.id, v.revision, bytes, job);
      return {
        data: {
          video: v.id,
          revision: v.revision,
          url: link(v.id, v.revision),
          type: "video/mp4",
          bytes: bytes.length,
        },
      };
    } catch (error) {
      store.fail(job);
      throw error;
    } finally {
      clearInterval(heartbeat);
    }
  }
  function source(a: Actor, p: { video: string; asset: string }) {
    const m = store.assets(a, p.video).find((x) => x.id === p.asset);
    if (!m) invalid("Choose a media file from this project.");
    return m;
  }

  return [
    action(
      "list_videos",
      "/videos",
      "Find recent personal and shared projects by title.",
      z.strictObject({ text: z.string().trim().max(200).default("") }),
      "read",
      (a, p) => {
        const videos = store.list(a, p.text);
        return {
          data: { videos },
          items: videos.map(({ id, title, updated }) => ({
            id,
            title,
            type: "video",
            at: updated,
            open: { tool: "open_video", arguments: { video: id } },
          })),
        };
      },
      { home: { search: "text" } },
    ),
    action(
      "create_video",
      "/videos",
      "Create a private sequence of titles or 3D scenes in seconds. Import media after creating the project.",
      z.strictObject({
        operationKey,
        title: title.default("Untitled video"),
        ...tracks,
        scenes: tracks.scenes.optional(),
      }),
      "write",
      (a, { operationKey: key, ...p }) => ({
        data: store.create(
          a,
          {
            ...p,
            scenes: p.scenes ?? [
              {
                text: "Opening scene",
                transition: "cut",
                seconds: 3,
                background: "#13283b",
                color: "#ffffff",
              },
            ],
          },
          key,
        ),
      }),
      { start: "New video", actionVersion: 1, retry: "key" },
    ),
    action(
      "read_video",
      "/videos/:video",
      "Read the complete cut and current revision. Times are in seconds.",
      z.strictObject(id),
      "read",
      (a, p) => ({ data: store.read(a, p.video) }),
    ),
    action(
      "open_video",
      "/videos/:video/open",
      "Open the interactive timeline beside chat, with comments and source media.",
      z.strictObject(id),
      "read",
      (a, p) => ({
        data: {
          project: store.read(a, p.video),
          role: a.scopes.includes("write") ? store.access(a, p.video).role : "viewer",
          media: store.assets(a, p.video),
          comments: store.notes(a, p.video),
          url: origin + "/studio#" + p.video,
        },
      }),
    ),
    action(
      "list_media",
      "/videos/:video/media",
      "List imported asset IDs, types and durations. Import from the editor or POST file bytes to /v1/videos/{video}/media.",
      z.strictObject(id),
      "read",
      (a, p) => ({ data: { media: store.assets(a, p.video) } }),
    ),
    action(
      "import_media",
      "/videos/:video/import",
      "Add a small base64-encoded MP4, MP3 or WAV from a client, up to 4 MiB. Prefer the binary SDK upload for files up to 32 MiB. Never paste media into chat.",
      z.strictObject({
        ...id,
        name: title,
        type: z.enum(["audio/mpeg", "audio/wav", "video/mp4"]),
        base64: z.string().min(4).max(5592408),
      }),
      "write",
      async (a, p) => {
        store.access(a, p.video, "editor");
        const data = Buffer.from(p.base64, "base64");
        if (data.length > 4 * 1024 * 1024 || data.toString("base64") !== p.base64)
          invalid("Supply valid base64 for at most 4 MiB.");
        const meta = await probe(data, p.name, p.type);
        return { data: store.add(a, p.video, meta, data) };
      },
    ),
    action(
      "add_voiceover",
      "/videos/:video/voiceover",
      "Mix an imported spoken track with the existing audio. Start is timeline time, trim is source time, both in seconds.",
      z.strictObject({ ...target, ...soundtrack.omit({ kind: true }).shape }),
      "write",
      (a, p) => {
        const v = current(a, p);
        const { video, revision, ...clip } = p;
        return {
          data: store.edit(a, video, revision, { ...v, audio: [...v.audio, { ...clip, kind: "voiceover" }] }),
        };
      },
    ),
    action(
      "set_subtitles",
      "/videos/:video/subtitles",
      "Replace subtitles with plain SRT or WebVTT text. Use edit_video with subtitles for individual timed cues or [] to clear.",
      z.strictObject({ ...target, text: z.string().max(48000) }),
      "write",
      (a, p) => {
        const v = current(a, p);
        return { data: store.edit(a, p.video, p.revision, { ...v, subtitles: parseCaptions(p.text) }) };
      },
    ),
    action(
      "read_subtitles",
      "/videos/:video/subtitles",
      "Export current subtitles in SRT or WebVTT format.",
      z.strictObject({ ...id, format: z.enum(["srt", "vtt"]).default("srt") }),
      "read",
      (a, p) => {
        const v = store.read(a, p.video);
        return { data: { revision: v.revision, text: serializeCaptions(v.subtitles, p.format) } };
      },
    ),
    action(
      "inspect_media",
      "/videos/:video/inspect",
      "Inspect a source MP4 frame before cutting. Time in seconds.",
      z.strictObject({ ...id, asset: videoId, at: z.number().min(0).max(3600) }),
      "read",
      async (a, p) => {
        const m = source(a, p);
        if (m.type !== "video/mp4" || p.at >= m.duration) invalid("Pick a time inside an MP4.");
        return { data: { ...p }, image: await frame(store.asset(a, p.video, p.asset), p.at) };
      },
      {},
      "POST",
    ),
    action(
      "analyze_media",
      "/videos/:video/analyze",
      "Find scene changes, audio levels, pauses and suggested keep ranges over up to 180 source seconds. Review before using suggested trims with edit_video. Threshold in dB and pause, margin and offset in seconds.",
      z.strictObject({
        ...id,
        asset: videoId,
        threshold: z.number().min(-80).max(-10).default(-35),
        pause: z.number().min(0.15).max(10).default(0.6),
        margin: z.number().min(0).max(2).default(0.12),
        offset: z.number().min(0).max(3600).default(0),
      }),
      "read",
      async (a, p) => {
        const m = source(a, p);
        return {
          data: await analyze(store.asset(a, p.video, p.asset), m, p.threshold, p.pause, p.margin, p.offset),
        };
      },
      {},
      "POST",
    ),
    action(
      "edit_video",
      "/videos/:video/edits",
      "Replace only supplied tracks or title at this revision. Preserve omitted tracks. Audio can overlap, with trim, volume and fades. Text and picture-in-picture overlays have absolute times. Use an MP4 asset ID and percent x, y, width for a muted layer.",
      z.strictObject(ready),
      "write",
      (a, p) => {
        const v = current(a, p);
        const { video, revision, ...edits } = p;
        if (!Object.keys(edits).length) invalid("Supply at least one edit.");
        return { data: store.edit(a, video, revision, { ...v, ...edits }) };
      },
    ),
    action(
      "cut_video",
      "/videos/:video/cuts",
      "Atomically insert, remove, replace, move or split shots. Zero-based indices refer to the result of each preceding operation. Split at seconds relative to that shot. Audio and captions keep absolute timing.",
      z.strictObject({ ...target, operations: z.array(operation).min(1).max(100) }),
      "write",
      (a, p) => ({
        data: store.edit(a, p.video, p.revision, applyOperations(current(a, p), p.operations)),
      }),
    ),
    action(
      "list_comments",
      "/videos/:video/comments",
      "Read recent review notes with original times and revisions.",
      z.strictObject(id),
      "read",
      (a, p) => ({ data: { comments: store.notes(a, p.video) } }),
    ),
    action(
      "comment_video",
      "/videos/:video/comments",
      "Pin a review note to a time and revision.",
      z.strictObject({
        ...target,
        at: z.number().min(0),
        operationKey,
        body: z.string().trim().min(1).max(2000),
      }),
      "write",
      (a, p) => ({ data: store.comment(a, p.video, p.revision, p.at, p.body, p.operationKey) }),
      { actionVersion: 1, retry: "key" },
    ),
    action(
      "resolve_comment",
      "/videos/:video/resolve",
      "Resolve or reopen a review note.",
      z.strictObject({ ...id, comment: z.uuid(), resolved: z.boolean() }),
      "write",
      (a, p) => ({ data: store.resolve(a, p.video, p.comment, p.resolved) }),
    ),
    action(
      "video_history",
      "/videos/:video/history",
      "List the most recent 100 revisions with people, agent names and timestamps.",
      z.strictObject(id),
      "read",
      (a, p) => ({ data: { versions: store.history(a, p.video) } }),
    ),
    action(
      "read_revision",
      "/videos/:video/revision",
      "Inspect one saved timeline revision.",
      z.strictObject({
        ...id,
        revision: z.union([
          revision,
          z
            .string()
            .regex(/^[1-9][0-9]*$/)
            .transform(Number)
            .pipe(revision),
        ]),
      }),
      "read",
      (a, p) => ({ data: store.past(a, p.video, p.revision) }),
      { actionVersion: 1, reference: ["video", "revision"] },
      "POST",
    ),
    action(
      "restore_video",
      "/videos/:video/restore",
      "Restore a saved timeline as a new revision, preserving history.",
      z.strictObject({ ...target, from: revision }),
      "write",
      (a, p) => ({ data: store.edit(a, p.video, p.revision, store.past(a, p.video, p.from)) }),
    ),
    action(
      "render_video",
      "/videos/:video/render",
      "Render a short cut synchronously and return the private MP4 URL. Prefer start_render for longer cuts.",
      z.strictObject(target),
      "write",
      (a, p) => encode(a, current(a, p)),
    ),
    action(
      "start_render",
      "/videos/:video/jobs",
      "Queue a HyperFrames MP4 render and return immediately. Check render_status before downloading.",
      z.strictObject(target),
      "write",
      (a, p) => {
        const v = current(a, p);
        const job = store.begin(a, v.id, v.revision);
        void encode(a, v, job).catch(() => {});
        return { data: { status: "rendering", revision: v.revision, job } };
      },
      { actionVersion: 1, retry: "job" },
    ),
    action(
      "render_status",
      "/videos/:video/status",
      "Check the current revision's export. For Kit connections, open Studio to download. The API URL requires a direct Video read token.",
      z.strictObject(id),
      "read",
      (a, p) => {
        const { revision } = store.read(a, p.video);
        const job = store.job(a, p.video, revision);
        const rendering = job?.status === "rendering";
        const ready = store.rendered(a, p.video);
        return {
          data: {
            revision,
            job: job?.job ?? null,
            status: rendering
              ? "rendering"
              : ready
                ? "ready"
                : job?.status === "failed"
                  ? "failed"
                  : "unrendered",
            url: ready ? link(p.video, revision) : null,
            studio: origin + "/studio#" + p.video,
          },
        };
      },
    ),
    action(
      "inspect_frame",
      "/videos/:video/frame",
      "Inspect an actual frame of the current MP4. Time in seconds, before the end.",
      z.strictObject({ ...target, at: z.number().min(0).max(180) }),
      "read",
      async (a, p) => {
        const image = await frame(store.video(a, p.video, p.revision), p.at);
        return { data: { ...p }, image };
      },
      {},
      "POST",
    ),
  ];
}
