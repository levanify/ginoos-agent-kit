# Changes

## 0.3.0

- Needs Agent Access 0.3 and Agent Kit 0.1. Who may use Video through Kit is now a permit: `agent-access permit video --to
  "Acme" --scopes read,write`. `KIT_POLICY` and `VIDEO_MCP` are gone. The names and inputs of all tools are the same.
- Admins see on the page **Agent actions** of Agent Access what agents did in Video, with and without Kit. It has the
  tool, how it ended and the ID of the project, and never a title, a caption or a comment.
- The compact editor also works in a Kit that gives the product another name.
- Fixed: a wrong input over MCP is now refused in the same words as over HTTP, and marked as a mistake in the request.
- Fixed: imported captions keep their exact times. `00:00:01,707` could become 1.7069999999999999 seconds.
- Releases have a package to install, `agent-video-sdk-0.3.0.tgz`, with the client, the server and the engine.
- The server needs Node 26. An existing database is upgraded when it starts, so copy it first.

## 0.2.0

- Render jobs, their leases and the answers to retried requests are kept in the database.
- Studio in chat apps has an address that changes with its version, and saved revisions can be linked to.
