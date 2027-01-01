# API and operations

## TypeScript

This repository is a private workspace package for local builds. Its public source entry points are `src/client.ts`, `src/effect.ts`, `src/server.ts` and `src/engine.ts`. Generated JavaScript and declarations are in `dist` after a build.

```ts
import { createClient } from "./src/client.ts";
import { readFile, writeFile } from "node:fs/promises";

const video = createClient({ origin: "http://localhost:4800", token: process.env.VIDEO_TOKEN! });
const project = await video.create({ title: "Launch" });
const clip = await video.upload(project.id, "opening.mp4", "video/mp4", await readFile("opening.mp4"));
const cut = await video.edit(project.id, {
  revision: project.revision,
  scenes: [
    { asset: clip.id, seconds: 3, trim: 1, effect: "vivid", volume: 0.7 },
    { text: "See you there", seconds: 2, transition: "fade" }
  ],
  overlays: [{ text: "Launch day", start: 0, seconds: 1.5 }]
});
await video.comment(cut.id, cut.revision, 2, "Is the pace right?");
await video.render(cut.id, cut.revision);
await writeFile("launch.mp4", await video.download(cut.id, cut.revision));
```

This example needs a source at least four seconds long. For long exports call `startRender`, poll `status` and download only when the returned revision matches. The client never forwards a bearer to a returned download URL.

Programs that use [Effect](https://effect.website) take the same client as a service from `src/effect.ts`. Each method has its failures in the type: `VideoRefused` with the status of HTTP, `VideoUnreachable` if there was no answer, and `WrongAddress` if nothing was sent. Such a program needs `effect` 4.2.3 in its own `package.json`, the version that Video uses.

```ts
import { VideoClient } from "@agent-video/sdk/effect";
import { Effect, Redacted } from "effect";

const launch = Effect.gen(function* () {
  const video = yield* VideoClient;
  return yield* video.create({ title: "Launch" });
}).pipe(Effect.catchTag("VideoRefused", ({ status }) => Effect.succeed(`Refused: ${status}`)));

const token = Redacted.make(process.env.VIDEO_TOKEN ?? "");
await Effect.runPromise(Effect.provide(launch, VideoClient.layer({ origin: "http://localhost:4800", token })));
```

It also has the schemas of a cut. Without Effect, `src/engine.ts` has the same parts with `parse` and `safeParse`: `cut.parse(data)` gives the cut with its defaults, or throws a `Refusal` that names what is wrong.

## Discovery

The public endpoints are `GET /healthz` and `GET /v1/openapi.json`. Streamable HTTP MCP is at `/mcp`. REST calls under `/v1/videos` and MCP use `Authorization: Bearer …`. Same-origin browser sessions use `/api`. Write requests from the browser require a matching Origin. An agent bearer cannot administer sharing. Agent Access hears of each call of an agent: the operation, how it ended and the ID of the project, for the page **Agent actions**. Use the OpenAPI operation IDs or the MCP tool schemas for exact fields.

| Work | MCP tools |
| --- | --- |
| Find, create, resume | `list_videos`, `create_video`, `open_video`, `read_video`, `list_media` |
| Import and inspect | `import_media`, `inspect_media`, `analyze_media` |
| Narrate and caption | `add_voiceover`, `set_subtitles`, `read_subtitles` |
| Modify a sequence | `edit_video`, `cut_video` |
| Review | `list_comments`, `comment_video`, `resolve_comment` |
| History | `video_history`, `read_revision`, `restore_video` |
| Export and verify | `render_video`, `start_render`, `render_status`, `inspect_frame` |

Upload raw bytes with `POST /v1/videos/{video}/media?name=clip.mp4`, specifying the correct media type. Add `operationKey` to the query to send the same file again safely after a lost answer. An agent uses the returned asset ID on the timeline. For small files a programmatic client can call `import_media` with name, MIME type and base64 data. Prefer SDK binary transfer for large files. `GET /v1/videos/{video}/source` returns the editable ZIP. `GET /v1/videos/{video}/exports/{revision}` serves the last render. Editing invalidates it.

`cut_video` applies zero-based operations in order, with one atomic revision increment. `edit_video` replaces the supplied tracks in full. Omitted tracks remain intact. Times are seconds. A split adjusts the source in-point of the second piece of footage. For generated 3D and transition clips each resulting shot starts its own animation. Labels with the same `position` that share some time stand below each other in their order, above the captions. Sounds, layers and captions keep their time. If one of them then lies over another shot, or starts at another moment of its shot, the answer of `cut_video` has `misplaced`: each such clip with its track, index, time and the shots that it lies `over` now. Shifts of up to two frames are left out, and so is music that still starts with the film. Put them right with `edit_video`. A cut that leaves a clip past the end of the picture is refused, and the refusal names the clips. A stale revision returns HTTP 409 or an MCP tool refusal. Reread and reapply the intended change.

## Agent workflow for narrated edits

Call `inspect_media` for individual source frames and `analyze_media` for cuts, levels and silence. Analysis covers up to 180 seconds at a time. Set `offset` to move the source window. Defaults are −35 dB, a minimum pause of 0.6 seconds and 0.12 seconds of margin. The `keep` array gives source in-points and durations. Check suggested cuts against the transcript, breaths and visuals before applying them. After shortening a shot, adjust any absolute subtitle and sound times affected by the change.

```ts
const speech = await video.upload(cut.id, "speech.wav", "audio/wav", await readFile("speech.wav"));
const analysis = await video.analyze(cut.id, speech.id, { pause: 0.4 });
console.log(analysis.gaps, analysis.peakDb);
const mix = await video.addVoiceover(cut.id, cut.revision, {
  asset: speech.id, start: 0, seconds: Math.min(5, speech.duration), fadeOut: 0.1
});
const titled = await video.setSubtitles(cut.id, mix.revision, await readFile("speech.srt", "utf8"));
await writeFile("review.vtt", (await video.subtitles(cut.id, "vtt")).text);
await video.render(titled.id, titled.revision);
```

The example continues the five-second sequence above. Keep all cues inside that duration. Plain-text SRT and WebVTT cues must be ordered and non-overlapping, with at most 120 characters each. Multiline cues become a single line of text that wraps to fit. Styling and WebVTT metadata blocks are unsupported. Supply `subtitles: []` to clear captions or `subtitles: [{ start: 0, seconds: 2, text: "Here we go" }]` to author them directly in `edit_video`. A source ZIP includes `captions.srt` for captioned projects. Use `video.importSource(bytes)` on trusted ZIPs from this SDK to copy the timeline and media to a new project. A failed import can leave a partial private project.


## Deployment boundary

- Node 26 is required. Set `HOST`, `PORT` and `ORIGIN` as needed. Defaults are loopback, 4800 and `http://localhost:4800`. Terminate TLS at a reverse proxy and preserve authorization, authentication challenge and origin headers. Versions, discussions, permissions, files and the latest render live in Postgres. The [README](../README.md#where-the-data-is) has the settings.
- The login for a server has to own its database. It needs no other rights. Limits on time are set in each transaction, so a pooler such as PgBouncer works in transaction mode.
- Back up a server with `pg_dump`, and a bucket with the tools of its provider. For the built-in database stop the service and copy its folder. Protect backups like source footage.
- One film is rendered at a time in the whole database, however many copies of the service and organizations share it. Another render gets 503. A stop interrupts the render, and its job has failed at once. If the service was cut off, the job fails within about a minute after a service runs again. Either way somebody can start it again. A completed render only attaches to the revision it started from. Long-running work needs the asynchronous endpoint. Configure timeout, disk and CPU quotas in the host environment.
- The browser checks for saved revisions every three seconds and preserves unapplied inspector changes. Collaboration is optimistic and revision-based. The current release has no live cursors or simultaneous merging of individual fields.
- Maximum project length is 180 seconds, with 48 shots, 32 overlays, 150 subtitle cues and 12 audio clips. Individual clips require at least 0.125 seconds. Uploads are limited to 32 MiB per file and 256 MiB per project. Input files can run up to one hour. Standard REST JSON requests are limited to 64 KiB. MCP and the inline import endpoint allow 6 MiB requests for up to 4 MiB of base64-encoded source media before encoding. The recent project list shows up to 30 matches. The discussion and history lists show the latest 200 notes and 100 revisions.
- The renderer generates controlled HTML from validated fields. It accepts no arbitrary agent scripts or remote source URLs. Keep native decoders and Chromium updated. For a public service accepting untrusted uploads, isolate rendering and media probing in restricted workers, set tenant quotas, add rate limiting and monitor file growth. This release is intended for a trusted team.
- `vendor` holds the client of [Agent Access](https://github.com/levanify/agent-access-sdk/tree/main/packages/client), and the [database](https://github.com/levanify/agent-kit/blob/main/docs/database.md) and [product](https://github.com/levanify/agent-kit/tree/main/packages/product) packages of Agent Kit. `package.json` has their versions. Refresh an archive and the lockfile together.
- A new version upgrades the database when it starts, in steps that either finish or change nothing. Servers that start together wait for the first one. An older version refuses a database that a newer one has upgraded, so make a backup before an upgrade.

## Files and memory

An upload has at most 32 MiB, and a project at most 256 MiB of media. A film has at most 200 MB, unless files are in a bucket. A render that makes a larger one fails, and the log of the service says why.

A file is whole in the memory of the service while it is saved or read. This also holds for each request of a player for a part of a film. A render, and the source ZIP, hold all media that the cut uses. The most memory the service used for one file, without the renderer:

| File | Built-in database: save | read | Server: save | read |
| --- | --- | --- | --- | --- |
| Nothing yet | 1 GB on the first start | 0.4 GB | 0.1 GB | 0.1 GB |
| 32 MiB | 1.1 GB | 0.9 GB | 0.2 GB | 0.4 GB |
| 128 MiB | 2.5 to 4 GB | 1.9 GB | 0.4 GB | 1.1 GB |
| 199 MiB | 2.5 to 4 GB | 3.4 GB | 0.5 GB | 1.4 GB |

The built-in database does not give memory back until the service stops. For long films or many people use a server with a bucket. With a bucket, a film and its media are never in the database, and what an edit leaves behind there goes away after a day.
