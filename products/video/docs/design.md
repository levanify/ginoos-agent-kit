# Why the editable project lives on the server

A coding agent can build an excellent video on a local machine. The next editor needs the source, assets, decisions and current cut. Agent Video keeps that state in a project reachable through a single API. Chat transcripts and credentials stay with the client.

## What we reused

- [HyperFrames](https://github.com/heygen-com/hyperframes/tree/175178d6f2b9df8ac66704432a7ef5ca1ef8b0d5) documents workflows for [Claude Code](https://github.com/heygen-com/hyperframes/blob/main/docs/guides/with-claude-code.mdx) and [Codex](https://github.com/heygen-com/hyperframes/blob/main/docs/guides/with-codex.mdx). We use the published 0.10.82 packages. The headless SDK sets clip timing and track indices. Player previews the composition. Producer uses Chromium and FFmpeg to encode it. The studio and sharing UI in this repository use Agent Video's server and permissions.
- HyperFrames Studio supports [comments at a moment in a video](https://github.com/heygen-com/hyperframes/blob/main/docs/studio-app/edit-with-the-agent.mdx). In Agent Video the same notes are visible through the browser, HTTP and MCP, with the time and original revision attached.
- [Three.js](https://github.com/mrdoob/three.js) supplies procedural geometry and transformations. The [HyperFrames seek protocol](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes/references/runtimes.md) lets the preview and renderer evaluate geometry at any instant. The built-in shapes project triangles onto a 2D canvas so a CPU-only render worker can draw them. A project ZIP with 3D content includes the Three.js module and license.
- [OpenCut](https://github.com/OpenCut-app/OpenCut) describes an editor API, MCP and a headless workflow as goals of its rewrite. This release uses HyperFrames for those rendering capabilities and implements its own project operations.

## What the service owns

[Agent Access](https://github.com/levanify/agent-access-sdk) supplies identities, browser sign-in, agent token validation, directory lookup and the sharing component. The service owns project roles and revision checks. The same actions implement REST and MCP. The [Agent Kit product contract](https://github.com/levanify/agent-kit/blob/main/docs/product-contract.md) describes how the gateway can discover those actions.

The editable source of truth is a structured timeline plus immutable media assets. This keeps agent changes reviewable. An agent can change the cut without generating executable code or needing to read every source file. The ZIP export is a one-way handoff for projects that need custom HTML or animation code.

## How agents can plan a cut

- [FireRed OpenStoryline](https://github.com/FireRedTeam/FireRed-OpenStoryline) uses a timestamped transcript to make a rough cut of spoken material. [Whisper](https://github.com/openai/whisper) can produce timed subtitle files and [WhisperX](https://github.com/m-bain/whisperX) supports more precise word alignment and speaker attribution. Video accepts plain SRT or WebVTT cues from an agent or external transcriber. The agent can change timing and wording on the same timeline as the footage.
- [Auto-Editor](https://github.com/WyattBlue/auto-editor) uses audio thresholds and margins for automatic edits. [LosslessCut](https://github.com/mifi/lossless-cut) offers scene and silence detection. Our `analyze_media` measures levels, pauses and scene changes locally using FFmpeg. It returns proposed source intervals with breathing room. An editor can keep an intentional pause. For example, the narrated pendulum demonstration holds the pause while the pendulums form two rows.
- [Shorz](https://github.com/Vossy/ai-video-agent) exposes video operations to multiple coding agents through MCP. Here a client can inspect frames from both the original source and the exported video. It can compare the result with a time-coded review note, then revise a track and share the new revision across clients.

These are workflow references. Video runs the media analysis locally. There are no bundled transcription, voice synthesis or diarization models.
