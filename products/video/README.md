# Agent Video SDK

Open a shared video timeline in a browser, edit it with a coding agent, and resume it from another client. The service keeps the footage, timeline, discussion, revision history and latest MP4. A client needs a connection to the service and permission to see the project.

![Agent Video Studio showing a Three.js scene, inspector and timeline](docs/studio.png)

## Run locally

Use Node 26, pnpm 10.34.11 (`npm install --global pnpm@10.34.11`), FFmpeg with FFprobe, Chromium and DejaVu Sans. On Debian the system packages are `ffmpeg chromium fonts-dejavu-core`. If Chromium is elsewhere, set `PRODUCER_HEADLESS_SHELL_PATH` to its executable.

```sh
git clone https://github.com/levanify/miso-agent-stack.git
cd miso-agent-stack/products/video
pnpm install --frozen-lockfile
export OWNER_KEY="$(openssl rand -hex 32)"
pnpm start
```

Keep `OWNER_KEY` private and stable. Open [Studio](http://localhost:4800/studio), sign in with that value and choose **Try a 3D sequence** or **New project**. The owner key signs a person into the browser. **Connect agent** gives you a separate bearer token for the MCP and HTTP APIs.

For Docker Compose, put `OWNER_KEY` in a private `.env` and run `docker compose up --build`. The default port binds to loopback. A named volume holds the database.

## Where the data is

Video keeps its data in Postgres. Without settings, Postgres runs inside the service and writes to the folder `data/video`. One process can use that folder at a time. To use a server, set `DATABASE_URL=postgres://…` with a database of its own for Video. Several copies of the service can share that.

| Setting | |
| --- | --- |
| `DATABASE_URL` | A Postgres server. Tested with version 18 |
| `DATABASE` | Without a server: another folder, or the SQLite file of an earlier version |
| `DATABASE_POOL` | Most connections to the server. 5 if not set |
| `SQLITE_FILE` | Fills a new, empty database on a server from the SQLite file of an earlier version |
| `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Keeps media and films in a bucket that speaks S3, such as Cloudflare R2. Without these they are in the database |

**From 0.3.0 or before:** stop the service, copy `data/video.sqlite`, and start the new version. It moves the data once into `data/video.sqlite.postgres` and leaves the old file as it was. For a server, set `DATABASE_URL` and `SQLITE_FILE` for the first start. You can delete the old file later, and `DATABASE` can go on naming it.

Large files need memory. [API and operations](docs/api.md#files-and-memory) says how much.

## Edit and review

- Import H.264 MP4 with optional AAC, WAV or MP3. Click a media item to append a shot or place sound at the playhead. **Layer** adds a muted inset. **Audio** uses a video as an independent sound source.
- Drag shots to reorder them. Drag a sound or overlay to change its start. Click the ruler to seek, use arrow keys to step one frame, Space to play and S to split. The inspector edits source in-point, duration, framing, brightness, filter, volume, fades and placement. Click **Apply changes** to save.
- Add a title, timed caption or animated Three.js mesh. The preview and export use the same [HyperFrames](https://github.com/heygen-com/hyperframes) composition. The three built-in geometries have editable colors, duration and rotations.
- In **Review**, pin a note to the playhead. Notes retain the revision and time they refer to. In **History**, restore a cut as a new revision. Another person's edit never overwrites an already saved revision. If two edits start from the same revision, the second receives a conflict and must be reapplied.
- **Export MP4** renders 1280 × 720 H.264 at 24 fps, with AAC when there is audio. **Source ZIP** downloads the current HTML composition, timeline JSON and referenced media. Unzip it and run `npx hyperframes@0.10.82 preview` in that folder for HyperFrames Studio. Local changes to that copy do not sync back.

## Speech and subtitles

Import a spoken WAV or MP3, move the playhead and choose **Voiceover** under the asset. Adjust its source in-point, duration, volume and fades independently from music, effects and camera audio. Lower the music volume where necessary. The audio role is a label. The mixer does not automatically adjust gain.

Use **Import SRT / VTT** to replace the caption track or **Subtitle at playhead** to add one cue. Select a cue to revise the text and timing. Exports show the captions in the picture. **Save SRT** downloads editable captions separately. Clients can supply a recording or use a speech service of their choice.

The [narrated example](examples/narrated.ts) shows how to assemble a 21.5-second lesson from an animated source clip, speech and six timed cues. Place your recording in `lesson/narration.wav` using the script and timings in [pendulums.srt](examples/pendulums.srt).

```sh
mkdir -p lesson
node examples/pendulums.ts lesson/master.mp4
node examples/narrated.ts lesson
```

The second script uses the SDK to analyze speech, inspect the source, assemble the timeline and write `finished.mp4`, `finished.srt` and `finished.zip`. To open a trusted Agent Video source ZIP as a **new** private project, set `VIDEO_TOKEN` for the running service and run `node examples/import.ts lesson/finished.zip`. Set `ORIGIN` if the service runs elsewhere. The importer reads the timeline and referenced media. It ignores HTML and scripts. Discussion, history, access grants and rendered files stay with the original project.


## Connect Codex and Claude

Use the same server URL and organization in each client. For the single-owner setup, put the **Connect agent** token in `VIDEO_TOKEN` in the client environment. Keep it out of code and chat.

```sh
codex mcp add video --url http://localhost:4800/mcp --bearer-token-env-var VIDEO_TOKEN
```

For Claude Code, use this HTTP server entry in your local MCP configuration. Claude Code expands the environment variable at startup.

```json
{
  "mcpServers": {
    "video": {
      "type": "http",
      "url": "http://localhost:4800/mcp",
      "headers": { "Authorization": "Bearer ${VIDEO_TOKEN}" }
    }
  }
}
```

With Agent Access, add the registered HTTPS MCP URL without a static authorization header and complete the client's sign-in flow. An agent can find a project with `list_videos` and show it with `open_video`. A client supporting MCP Apps can display the [compact editor](docs/panel.png) alongside the conversation. Other clients receive project data and a Studio URL. The compact view supports scene edits, cuts, notes and inspection of rendered frames. Use Studio for continuous playback and media import.

Try a handoff across clients.

> Create a video called Orbit. Open with a four-second lilac torus knot, then a two-second title. Leave a note at 2 seconds asking whether the cut should happen sooner.

> Open Orbit. Read the notes, split the first shot at 2 seconds, and replace its second half with a green icosahedron. Render and inspect frames at 1 and 3 seconds.

## Work with other people

Single-owner mode shares one identity across its agents. For individual accounts, register a Video project in [Agent Access](../access) and configure the service with its credentials. In `products/access`, use your own domains.

```sh
pnpm agent-access connect video --server https://access.example.com --url https://video.example.com --out video.env
```

Set `ORIGIN=https://video.example.com` and the generated `AGENT_ACCESS_URL`, `AGENT_ACCESS_ID` and `AGENT_ACCESS_SECRET`. Remove `OWNER_KEY` from this process. The registered resource is exactly `https://video.example.com/mcp`. An embedded installation can instead use `HOST_APP_SECRET` and `HOST_APP_URL`. Configure one identity mode per deployment, with its own database.

An owner can grant viewer, commenter or editor access through **Share**. Viewer access includes source files. A commenter can add notes. Editors can change the timeline, import media, resolve notes and render. Only a person who owns the project can change its permissions. API requests check both the connection scope and the project role.

## Connect through Miso Agent Stack

With [Miso Agent Stack](../../docs/installation.md), Claude and Codex use one Kit address for Video and the other products.

1. Connect Video to the Agent Access server that Kit uses, as described above, and start it with the settings in `video.env`. Keep the personal demo database separate.

   ```sh
   agent-access connect video --url https://video.example.com --out video.env
   ```

2. Say who may use Video through Kit, here or on the page **Products** of Agent Access. Use `read` for review, or `read,write` for editing. It works at once, and nothing changes or restarts in Kit. To withdraw Video, use `--scopes none`.

   ```sh
   agent-access permit video --to "Acme" --scopes read,write
   ```

3. Connect to the Kit address. Whoever allowed future products there has Video the next time their app reads the list of tools. Others connect again and tick it. In `kit_home` choose **New video** or search by project title. Use `video_open_video` to see the timeline and `video_cut_video` to edit against its revision.
4. Use `video_start_render`, `video_render_status` and `video_inspect_frame` for exports. Follow the Studio link to download the MP4 as a signed-in person. Send Kit credentials only to Kit. Direct SDK calls and binary downloads require their own Video credentials.

The page **Agent actions** of Agent Access lists what agents did in Video, with and without Kit: the tool, how it ended and the ID of the project. It never has titles, captions or comments.

## Develop

```sh
pnpm check          # Repository standard, lint, format, types and tests, with a real encoding
pnpm test:browser   # Studio and the compact panel in Chromium, from import to export
pnpm test:nightly   # Many more random cases, and the films of the examples. Runs every night on GitHub
pnpm test:failures  # What goes wrong with every server one day, such as a crash after each save. Needs a real Postgres in TEST_DATABASE_URL
pnpm build          # JavaScript and declarations in dist
pnpm verify         # All of the above
pnpm test:codex     # The installed Codex as a client, no model turn
pnpm test:access    # OAuth with Agent Access, from the folder beside this one
pnpm demo           # Write demo.mp4 and the editable demo.zip
```

[AGENTS.md](AGENTS.md) says where things go and which rules the checks enforce. The tests use Chromium at `CHROMIUM` or `/usr/bin/chromium`, and `PRODUCER_HEADLESS_SHELL_PATH` for rendering. Set `ARTIFACTS` to a folder to keep the screenshots and the MP4 of the browser tests. Set `CLAUDE_BIN` to a Claude Code executable for an additional MCP health check in the Codex test. Test client configuration lives in a temporary directory.

See [API and operations](docs/api.md) for limits, deployment and SDK usage, and [design references](docs/design.md) for the underlying projects. Apache-2.0.
