import { z } from "zod";
import { action, operationKey } from "./action.ts";
import { analyze } from "./analysis.ts";
import {
  applyOperations,
  duration,
  invalid,
  misplaced,
  operation,
  revision,
  soundtrack,
  title,
  tracks,
  videoId,
} from "./engine.ts";
import { frame, probe } from "./render.ts";
import type { Actor, Store } from "./store.ts";
import { parseCaptions, serializeCaptions } from "./subtitles.ts";
import { encode, type Renderer } from "./worker.ts";

const id = { video: videoId };
/** A write names the revision it was made for. After any other edit it is refused, so a repeat cannot double it. */
const target = { ...id, revision };

/** Everything that people and agents can do. AGENTS.md says what a new action needs besides its entry here. */
export function actions(store: Store, render: Renderer, origin: string) {
  const link = (video: string, revision: number) => `${origin}/v1/videos/${video}/exports/${revision}`;
  const studio = (video: string) => origin + "/studio#" + video;
  async function source(actor: Actor, p: { video: string; asset: string }) {
    const media = (await store.assets(actor, p.video)).find((m) => m.id === p.asset);
    if (!media) invalid("Choose a media file from this project.");
    return media;
  }

  return [
    action({
      name: "list_videos",
      path: "/videos",
      description: "Find recent personal and shared projects by title.",
      scope: "read",
      input: z.strictObject({ text: z.string().trim().max(200).default("") }),
      kit: { home: { search: "text" } },
      async run(actor, { text }) {
        const videos = await store.list(actor, text);
        const items = videos.map(({ id, title, updated }) => ({
          id,
          title,
          type: "video",
          at: updated,
          open: { tool: "open_video", arguments: { video: id } },
        }));
        return { data: { videos }, items };
      },
    }),
    action({
      name: "create_video",
      path: "/videos",
      description:
        "Create a private sequence of titles or 3D scenes in seconds. Import media after creating the project.",
      scope: "write",
      input: z.strictObject({
        operationKey,
        title: title.default("Untitled video"),
        ...tracks,
        scenes: tracks.scenes.optional(),
      }),
      kit: { start: "New video", actionVersion: 1, retry: "key" },
      async run(actor, { operationKey, ...given }) {
        const opening = {
          text: "Opening scene",
          transition: "cut" as const,
          seconds: 3,
          background: "#13283b",
          color: "#ffffff",
        };
        const cut = { ...given, scenes: given.scenes ?? [opening] };
        return { data: await store.create(actor, cut, operationKey) };
      },
    }),
    action({
      name: "read_video",
      path: "/videos/:video",
      description: "Read the complete cut and current revision. Times are in seconds.",
      scope: "read",
      input: z.strictObject(id),
      run: async (actor, { video }) => ({ data: await store.read(actor, video) }),
    }),
    action({
      name: "open_video",
      path: "/videos/:video/open",
      description: "Open the interactive timeline beside chat, with comments and source media.",
      scope: "read",
      panel: true,
      opensPanel: true,
      input: z.strictObject(id),
      run: async (actor, { video }) => ({
        data: {
          project: await store.read(actor, video),
          role: actor.scopes.includes("write") ? (await store.access(actor, video)).role : "viewer",
          media: await store.assets(actor, video),
          comments: await store.notes(actor, video),
          url: studio(video),
        },
      }),
    }),
    action({
      name: "list_media",
      path: "/videos/:video/media",
      description:
        "List imported asset IDs, types and durations. Import from the editor or POST file bytes to /v1/videos/{video}/media.",
      scope: "read",
      input: z.strictObject(id),
      run: async (actor, { video }) => ({ data: { media: await store.assets(actor, video) } }),
    }),
    action({
      name: "import_media",
      path: "/videos/:video/import",
      description:
        "Add a small base64-encoded MP4, MP3 or WAV from a client, up to 4 MiB. Prefer the binary SDK upload for files up to 32 MiB. Never paste media into chat.",
      scope: "write",
      input: z.strictObject({
        ...id,
        name: title,
        type: z.enum(["audio/mpeg", "audio/wav", "video/mp4"]),
        base64: z.string().min(4).max(5592408),
      }),
      async run(actor, { video, name, type, base64 }) {
        await store.access(actor, video, "editor"); // Before the work of reading the file.
        const bytes = Buffer.from(base64, "base64");
        if (bytes.length > 4 * 1024 * 1024 || bytes.toString("base64") !== base64)
          invalid("Supply valid base64 for at most 4 MiB.");
        return { data: await store.add(actor, video, await probe(bytes, name, type), bytes) };
      },
    }),
    action({
      name: "add_voiceover",
      path: "/videos/:video/voiceover",
      description:
        "Mix an imported spoken track with the existing audio. Start is timeline time, trim is source time, both in seconds.",
      scope: "write",
      input: z.strictObject({ ...target, ...soundtrack.omit({ kind: true }).shape }),
      run: async (actor, { video, revision, ...clip }) => ({
        data: await store.edit(actor, video, revision, (now) => ({
          ...now,
          audio: [...now.audio, { ...clip, kind: "voiceover" }],
        })),
      }),
    }),
    action({
      name: "set_subtitles",
      path: "/videos/:video/subtitles",
      description:
        "Replace subtitles with plain SRT or WebVTT text. Use edit_video with subtitles for individual timed cues or [] to clear.",
      scope: "write",
      destructive: true,
      input: z.strictObject({ ...target, text: z.string().max(48000) }),
      run: async (actor, { video, revision, text }) => ({
        data: await store.edit(actor, video, revision, (now) => ({ ...now, subtitles: parseCaptions(text) })),
      }),
    }),
    action({
      name: "read_subtitles",
      path: "/videos/:video/subtitles",
      description: "Export current subtitles in SRT or WebVTT format.",
      scope: "read",
      input: z.strictObject({ ...id, format: z.enum(["srt", "vtt"]).default("srt") }),
      async run(actor, { video, format }) {
        const { revision, subtitles } = await store.read(actor, video);
        return { data: { revision, text: serializeCaptions(subtitles, format) } };
      },
    }),
    action({
      name: "inspect_media",
      path: "/videos/:video/inspect",
      description: "Inspect a source MP4 frame before cutting. Time in seconds.",
      scope: "read",
      method: "POST",
      input: z.strictObject({ ...id, asset: videoId, at: z.number().min(0).max(3600) }),
      async run(actor, p) {
        const media = await source(actor, p);
        if (media.type !== "video/mp4" || p.at >= media.duration) invalid("Pick a time inside an MP4.");
        return { data: { ...p }, image: await frame(await store.asset(actor, p.video, p.asset), p.at) };
      },
    }),
    action({
      name: "analyze_media",
      path: "/videos/:video/analyze",
      description:
        "Find scene changes, audio levels, pauses and suggested keep ranges over up to 180 source seconds. Review before using suggested trims with edit_video. Threshold in dB and pause, margin and offset in seconds.",
      scope: "read",
      method: "POST",
      input: z.strictObject({
        ...id,
        asset: videoId,
        threshold: z.number().min(-80).max(-10).default(-35),
        pause: z.number().min(0.15).max(10).default(0.6),
        margin: z.number().min(0).max(2).default(0.12),
        offset: z.number().min(0).max(3600).default(0),
      }),
      async run(actor, { video, asset, ...settings }) {
        const media = await source(actor, { video, asset });
        return { data: await analyze(await store.asset(actor, video, asset), media, settings) };
      },
    }),
    action({
      name: "edit_video",
      path: "/videos/:video/edits",
      description:
        "Replace only supplied tracks or title at this revision. Preserve omitted tracks. Audio can overlap, with trim, volume and fades. Text and picture-in-picture overlays have absolute times. Use an MP4 asset ID and percent x, y, width for a muted layer.",
      scope: "write",
      destructive: true,
      input: z.strictObject({
        ...target,
        title: title.exactOptional(),
        subtitles: tracks.subtitles.unwrap().exactOptional(),
        scenes: tracks.scenes.exactOptional(),
        audio: tracks.audio.unwrap().exactOptional(),
        overlays: tracks.overlays.unwrap().exactOptional(),
      }),
      async run(actor, { video, revision, ...edits }) {
        if (!Object.keys(edits).length) invalid("Supply at least one edit.");
        return { data: await store.edit(actor, video, revision, (now) => ({ ...now, ...edits })) };
      },
    }),
    action({
      name: "cut_video",
      path: "/videos/:video/cuts",
      description:
        "Atomically insert, remove, replace, move or split shots. Zero-based indices refer to the result of each preceding operation. Split at seconds relative to that shot. Sounds, layers and captions keep their time. `misplaced` lists those that lie over another shot now, or start at another moment of their shot: move them with edit_video.",
      scope: "write",
      panel: true,
      destructive: true,
      input: z.strictObject({ ...target, operations: z.array(operation).min(1).max(100) }),
      async run(actor, { video, revision, operations }) {
        let left: ReturnType<typeof misplaced> = [];
        const data = await store.edit(actor, video, revision, (now) => {
          left = misplaced(now, operations);
          return applyOperations(now, operations);
        });
        return { data: left.length ? { ...data, misplaced: left } : data };
      },
    }),
    action({
      name: "list_comments",
      path: "/videos/:video/comments",
      description: "Read recent review notes with original times and revisions.",
      scope: "read",
      input: z.strictObject(id),
      run: async (actor, { video }) => ({ data: { comments: await store.notes(actor, video) } }),
    }),
    action({
      name: "comment_video",
      path: "/videos/:video/comments",
      description: "Pin a review note to a time and revision.",
      scope: "write",
      panel: true,
      input: z.strictObject({
        ...target,
        at: z.number().min(0),
        operationKey,
        body: z.string().trim().min(1).max(2000),
      }),
      kit: { actionVersion: 1, retry: "key" },
      run: async (actor, { video, revision, at, body, operationKey }) => ({
        data: await store.comment(actor, video, revision, at, body, operationKey),
      }),
    }),
    action({
      name: "resolve_comment",
      path: "/videos/:video/resolve",
      description: "Resolve or reopen a review note.",
      scope: "write",
      input: z.strictObject({ ...id, comment: z.uuid(), resolved: z.boolean() }),
      run: async (actor, { video, comment, resolved }) => ({
        data: await store.resolve(actor, video, comment, resolved),
      }),
    }),
    action({
      name: "video_history",
      path: "/videos/:video/history",
      description: "List the most recent 100 revisions with people, agent names and timestamps.",
      scope: "read",
      input: z.strictObject(id),
      run: async (actor, { video }) => ({ data: { versions: await store.history(actor, video) } }),
    }),
    action({
      name: "read_revision",
      path: "/videos/:video/revision",
      description: "Inspect one saved timeline revision.",
      scope: "read",
      method: "POST",
      input: z.strictObject({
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
      kit: { actionVersion: 1, reference: ["video", "revision"] },
      run: async (actor, { video, revision }) => ({ data: await store.past(actor, video, revision) }),
    }),
    action({
      name: "restore_video",
      path: "/videos/:video/restore",
      description: "Restore a saved timeline as a new revision, preserving history.",
      scope: "write",
      destructive: true,
      input: z.strictObject({ ...target, from: revision }),
      run: async (actor, { video, revision, from }) => ({
        data: await store.edit(actor, video, revision, (_now, before) => before(from)),
      }),
    }),
    action({
      name: "render_video",
      path: "/videos/:video/render",
      description:
        "Render a short cut synchronously and return the private MP4 URL. Prefer start_render for longer cuts.",
      scope: "write",
      input: z.strictObject(target),
      async run(actor, { video, revision }) {
        const bytes = await encode(store, render, await store.begin(actor, video, revision));
        return { data: { video, revision, url: link(video, revision), type: "video/mp4", bytes } };
      },
    }),
    action({
      name: "start_render",
      path: "/videos/:video/jobs",
      description:
        "Queue a HyperFrames MP4 render and return immediately. Check render_status before downloading.",
      scope: "write",
      panel: true,
      input: z.strictObject(target),
      kit: { actionVersion: 1, retry: "job" },
      async run(actor, { video, revision }) {
        const lease = await store.begin(actor, video, revision);
        // `encode` records the failure on the job, which render_status shows.
        encode(store, render, lease).catch(() => {});
        return { data: { status: "rendering", revision, job: lease.job } };
      },
    }),
    action({
      name: "render_status",
      path: "/videos/:video/status",
      description:
        "Check the current revision's export. For Kit connections, open Studio to download. The API URL requires a direct Video read token.",
      scope: "read",
      panel: true,
      input: z.strictObject(id),
      async run(actor, { video }) {
        const { revision } = await store.read(actor, video);
        const job = await store.job(actor, video, revision);
        const ready = await store.rendered(actor, video, revision);
        let status = ready ? "ready" : "unrendered";
        if (job?.status === "rendering" || (job?.status === "failed" && !ready)) status = job.status;
        const url = ready ? link(video, revision) : null;
        return { data: { revision, job: job?.job ?? null, status, url, studio: studio(video) } };
      },
    }),
    action({
      name: "inspect_frame",
      path: "/videos/:video/frame",
      description: "Inspect an actual frame of the current MP4. Time in seconds, before the end.",
      scope: "read",
      method: "POST",
      panel: true,
      input: z.strictObject({ ...target, at: z.number().min(0).max(180) }),
      async run(actor, p) {
        const film = await store.video(actor, p.video, p.revision);
        if (p.at >= duration(await store.past(actor, p.video, p.revision)))
          invalid("Pick a time inside the film.");
        return { data: { ...p }, image: await frame(film, p.at) };
      },
    }),
  ];
}
export type ActionName = ReturnType<typeof actions>[number]["name"];
