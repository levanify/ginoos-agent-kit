# Try it and test it

## Try it locally

You need Docker, Office (`pnpm --filter @office/app build`), and the other products next to this repository: `pnpm siblings`
puts them there. Then use two terminals.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

```sh
pnpm plugins http://127.0.0.1:19674/mcp
```

The demo runs Kit, Agent Access and Office with temporary storage. The terminal says where a temporary key is. On the
sign-in page choose **I run this server** and enter it there. Keep it out of chats, plugins and settings. Ctrl+C stops
the demo and deletes its data. A new demo needs a new connection. Never forward or publish it.

`dist/agent-kit` is a local marketplace for Claude and Codex. An app that takes an MCP address can use that instead.

`pnpm demo:video` runs Kit, Agent Access and Video, and needs no Docker. It uses the same ports, so stop the other demo.
It needs FFmpeg and Chromium. Studio is at `http://127.0.0.1:19675/studio`, with the same sign-in.

## Run the products together

| Command | What runs | It also needs |
| --- | --- | --- |
| `pnpm suite` | Tables, Whiteboard, Brain, Memory and Video, with their panels. `KIT_VIDEO_RENDER=1` also renders a video | |
| `pnpm links` | Kanban, CRM and Harness | |
| `pnpm pilot` | Office and Sites | Docker. Stop the demo first |

They start everything on this computer with temporary data, and use the checkouts next to this repository.
[pilot/revisions.txt](../pilot/revisions.txt) has the commits that are known to work together. CI uses these for each
change, and the newest of all products every night.

## Desktop acceptance check

Run this in the actual applications before marking the desktop milestone complete. The automated browser uses a test host for panels.

1. In Claude, create a workbook called Quarterly revenue. Set B1 to 120, B2 to 50 and B3 to `=B1-B2`. Open the panel and edit B1 to 150 by hand.
2. In a fresh Codex chat, find the workbook through Kit, read history and confirm the same file ID. Change B2 to 55. Generate a document and slide deck from the calculated profit of 95.
3. In Claude, verify the new values and both new files. Change a paragraph and slide title in the panels. Reopen them in Codex. Record each app version and whether the editor appeared beside chat, inline, fullscreen or only as text.
4. Give another person editor access. Test independent edits, a conflicting edit to the same cell, a retried save and a downgrade to viewer. Verify no silent overwrite or duplicate save.
5. Enable Sites for one person, edit the same draft from both clients, then disable and restore Sites. Confirm the other person retains only Office. Revoke one client and verify the other still works.
