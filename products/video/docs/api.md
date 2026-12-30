# API and operations

## TypeScript

This repository is a private workspace package for local builds. Its public source entry points are `src/client.ts`, `src/server.ts` and `src/engine.ts`. Generated JavaScript and declarations are in `dist` after a build.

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

## Discovery

The public endpoints are `GET /healthz` and `GET /v1/openapi.json`. Streamable HTTP MCP is at `/mcp`. REST calls under `/v1/videos` and MCP use `Authorization: Bearer …`. Same-origin browser sessions use `/api`. Write requests from the browser require a matching Origin. An agent bearer cannot administer sharing. Use the OpenAPI operation IDs or the MCP tool schemas for exact fields.

| Work | MCP tools |
| --- | --- |
| Find, create, resume | `list_videos`, `create_video`, `open_video`, `read_video`, `list_media` |
| Modify a sequence | `edit_video`, `cut_video` |
| Review | `list_comments`, `comment_video`, `resolve_comment` |
| History | `video_history`, `read_revision`, `restore_video` |
| Export and verify | `render_video`, `start_render`, `render_status`, `inspect_frame` |

Upload raw bytes with `POST /v1/videos/{video}/media?name=clip.mp4`, specifying the correct media type. An agent uses the returned asset ID on the timeline. The MCP tools reference existing assets. File transfer goes through REST or Studio. `GET /v1/videos/{video}/source` returns the editable ZIP. `GET /v1/videos/{video}/exports/{revision}` serves the last render. Editing invalidates it.

`cut_video` applies zero-based operations in order, with one atomic revision increment. `edit_video` replaces the supplied tracks in full. Omitted tracks remain intact. Times are seconds. A split adjusts the source in-point of the second piece of footage. For generated 3D and transition clips each resulting shot starts its own animation. Audio and overlay positions stay anchored to timeline time. A stale revision returns HTTP 409 or an MCP tool refusal. Reread and reapply the intended change.

## Deployment boundary

- Node 24 is recommended. Set `HOST`, `PORT`, `ORIGIN` and `DATABASE` as needed. Defaults are loopback, 4800, `http://localhost:4800` and `data/video.sqlite`. Terminate TLS at a reverse proxy and preserve authorization, authentication challenge and origin headers. Files, versions, discussions, permissions and the latest render live in one SQLite database with WAL. Use a SQLite online backup or stop the service before copying the database. Protect backups like source footage.
- Run one process per database. The worker accepts one active render and refuses another with 503. A restart interrupts that render. Job state is in memory. A completed render only attaches to the revision it started from. Long-running work needs the asynchronous endpoint. Configure timeout, disk and CPU quotas in the host environment.
- The browser checks for saved revisions every three seconds and preserves unapplied inspector changes. Collaboration is optimistic and revision-based. The current release has no live cursors or simultaneous merging of individual fields.
- Maximum project length is 180 seconds, with 48 shots, 32 overlays and 12 audio clips. Individual clips require at least 0.125 seconds. Uploads are limited to 32 MiB per file and 256 MiB per project. Input files can run up to one hour. JSON requests are limited to 64 KiB. The recent project list shows up to 30 matches. The discussion and history lists show the latest 200 notes and 100 revisions.
- The renderer generates controlled HTML from validated fields. It accepts no arbitrary agent scripts or remote source URLs. Keep native decoders and Chromium updated. For a public service accepting untrusted uploads, isolate rendering and media probing in restricted workers, set tenant quotas, add rate limiting and monitor file growth. This release is intended for a trusted team.
- `vendor/agent-access-client-0.2.2.tgz` was packed from [Agent Access](https://github.com/levanify/agent-access-sdk/tree/ed6c0dc9d8d7325bfafeedbe3ddfb56247258fe6/packages/client). Refresh the archive and lockfile together.
