# Changes

## 0.6.0 (2 January 2027)

Agent Video is now in the repository [ginoos-agent-kit](https://github.com/levanify/ginoos-agent-kit), in the folder
`products/video`. New releases are there, under names such as `video-v1.2.3`. Older ones stay where they are.
If you build the image yourself, do it at the top of that repository: `docker build --file products/video/Dockerfile .`

**To go back to 0.5.1:** the new version adds a column to the database when it starts. Then 0.5.1 refuses to start with that
database, and changes nothing in it. A server of 0.5.1 that runs already goes on, and cannot start again later. So copy the
database before you upgrade. Either go back to the copy, or keep the work: on a Postgres server, stop all servers of Video,
make another copy, and run

```sql
BEGIN;
ALTER TABLE agent_jobs DROP COLUMN call;
DELETE FROM schema_version WHERE version > 4;
COMMIT;
```

Then 0.5.1 starts, with all projects and films.

The log of a render has the number of the call in Kit that asked for it, as `call`. That is what the column is for.

Fixed: a long render could lose the encoder, and then its film, when the database did not answer once or something else
went wrong while the render kept its place. Old files in a bucket were not removed any more after such an error, until the
next start. And HyperFrames, if it did not stop when it was told to, kept every later film waiting. Now each of these goes
on. Studio looks again if the server does not answer for a minute. Nothing has to be set.

`DATABASE_POOL` has to be at least 1. With 0 Video started, and then every request waited for a connection that never came.

Fixed: an agent that sent `import_media` again after a lost answer got the file twice, and both counted towards the 256
MiB of the project. The tool takes an `operationKey` now, as uploads over HTTP do: the same key gives the first answer
again. Without one everything is as before.

Fixed: a film that did not go on any more, such as when Chromium hangs, kept the encoder for up to 12 hours, and everybody
else heard that it is busy. Now it has failed when HyperFrames did not go on for 10 to 20 minutes. A film that is only slow
still takes as long as it needs. Who serves Video with a renderer of their own has to end that one themselves.

Fixed: when the server stopped while FFmpeg worked, FFmpeg could go on without it. Now it ends with the server, and so does
everything that it started itself.

Fixed: when the connection to the database was lost in the middle of a change that has several steps, the answer was a 500.
Now it is 503 `unavailable`, as everywhere else. It says so when the change may have been saved.

Fixed: a film that was saved in the same moment in which old files are removed could be lost. Now it always stays.

Fixed: the share dialog in Studio waited for ever when the server said nothing. Now it says after a minute that it did not
work. What somebody types into it stays while another change is saved.

An idle connection to the server stays open for 250 seconds, which is longer than load balancers keep one. It was 5 seconds,
and then a load balancer in front of Video answered 502 now and then. When the server stops, they close at once.

`compose.yaml` has a fixed name, `agent-video-sdk`, so that Docker finds the same volume in every folder. If you started it in
a folder with another name, go on with `COMPOSE_PROJECT_NAME=<that name>` in `.env`.

## 0.5.1 (1 January 2027)

Fixed: when a program that serves Video itself closes it while a change is under way, whoever sent the change now
hears that it may have been saved. Before, they heard "Try again soon". An agent gets a proper answer to its call, and
the log has a line for each request that was cut off. Nothing has to be set, and nothing that is stored changes.

## 0.5.0 (1 January 2027)

**Before you upgrade:** copy the database first. Then stop every server of 0.4.0 that uses it, and only then start the new
version. A server of 0.4.0 that goes on beside it cannot start again later. And if the new one breaks off in the middle of
a render, nobody can render on 0.4.0 for up to five minutes.

If people sign in to Video through Agent Access, update that to 0.5.1 before Video, because it repairs a security fault.

Version 0.4.0 refuses to start with a database that this version has used, and changes nothing in it. Either go back to
the copy, or keep the work: on a Postgres server, stop all servers of Video, make another copy, and run

```sql
BEGIN;
DROP TABLE agent_jobs;
ALTER TABLE jobs DROP COLUMN bytes, DROP COLUMN problem;
DELETE FROM schema_version WHERE version > 2;
COMMIT;
```

Then 0.4.0 starts, with all projects and films.

Video is built with Effect now. Tools, documented addresses, inputs, answers, pages and projects are the same.

**What can break**

- For programs that use `@agent-video/sdk/engine`: the parts of a cut keep `parse` and `safeParse`, but they are no longer
  Zod schemas. What does not fit is a `Refusal` with the code `invalid`. It was a `ZodError`.
- For programs that use `createClient`: what is no ID of a project, or no revision, throws an `Error` at once as before. It
  was a `ZodError`. An answer may have fields that this client does not know. It leaves them out, where 0.4.0 refused the
  answer.
- In types, `status` of a `Refusal` is a `number`. It was one of 400, 403, 404, 409 and 503.
- For programs that serve Video themselves with `createVideo`:
  - `app` has `fetch`, `request` and `routes`. It is no longer a Hono app, so what else Hono has, such as `app.route`, is
    gone. Send it requests with `app.fetch(request)`.
  - `close` gives the requests that began eight seconds to end. A film that is being made ends at once, and a caller who
    waits for it gets 503. In 0.4.0 the caller heard nothing.
  - After `close`, `app.fetch` answers every address with 503 and the code `closed`, also `/healthz` and `/mcp`. In 0.4.0
    pages gave 500, and a tool over MCP gave a result with `isError`.
- An address has to be written as documented: `/%761/videos` was read as `/v1/videos`, and is 404 now.

**What is better**

- The client of Agent Access is 0.5.1. When somebody proves that an address is theirs, a session in Video that another
  person had opened for it ends at once, if Agent Access is 0.5.1 too.
- A render that the service was making when it was cut off has failed within about a minute of the next start. It took up
  to five minutes. A stop ends a render at once, as before.
- A renderer of your own gets an `AbortSignal` as its fourth argument. It says that nobody wants the film any more, because
  the server stops. One that does not look at it goes on until it is done, and its film is not saved.
- For programs with Effect: `@agent-video/sdk/effect` has the client as a service, with each failure in its type, and the
  schemas of a cut. Everything in `@agent-video/sdk` and `@agent-video/sdk/server` keeps its name and gives the same promises.
- Video itself no longer needs Zod, Hono and the MCP server package.

**Known limits**

- If a request waits for a locked database, `close` returns after about ten seconds. That request gets its 503 only when
  the database lets go, and nothing of it is saved.
- What `/mcp` answers after `close` is no message of the protocol, and the log has no line about it.
- A program that uses the built-in database and never calls `close` ends by itself, but up to ten seconds after its work.
  That was so in 0.4.0.

## 0.4.0

- Video keeps its data in Postgres: inside the service, as before without anything to set up, or on a server with
  `DATABASE_URL`. Several copies of the service can share a server.
- A database of an earlier version moves by itself on the first start, and the old SQLite file stays as it was. Copy it
  first. For a server, also set `SQLITE_FILE` to that file. An older version cannot read what the new one writes.
- `DATABASE` can still name the old file, or now a folder. A new installation uses the folder `data/video`.
- One process at a time can use the built-in database. A second one is refused. Use a server for more.
- Media and films can be kept in a bucket such as Cloudflare R2, with `S3_BUCKET` and the settings that belong to it.
- Without a bucket, a film can have at most 200 MB. A larger one from before is left behind when the database moves, and
  can be rendered again. The service needs more memory than before for large files: see `docs/api.md`.
- For programs that run the server themselves: `createVideo` and its `close` now return promises, so `await` them. It
  takes `pool`, `sqliteFile` and `bucket`, and `database` can be the address of a server. A renderer of your own gets
  each media file as a promise.
- Tools, addresses, inputs and answers are the same.

## 0.3.0

- Needs Agent Access 0.3 and Agent Kit 0.1. Who may use Video through Kit is now a permit: `agent-access permit video --to
  "Acme" --scopes read,write`. `KIT_POLICY` and `VIDEO_MCP` are gone. The names and inputs of all tools are the same.
- Admins see on the page **Agent actions** of Agent Access what agents did in Video, with and without Kit. It has the
  tool, how it ended and the ID of the project, and never a title, a caption or a comment.
- The compact editor also works in a Kit that gives the product another name.
- Fixed: a wrong input over MCP is now refused in the same words as over HTTP, and marked as a mistake in the request.
- Fixed: imported captions keep their exact times. `00:00:01,707` could become 1.7069999999999999 seconds.
- `cut_video` says in `misplaced` which sounds, layers and captions lie over another shot after the cut, or start at
  another moment of their shot. The field is only there when it has something to say. A client of 0.2.0 refuses an answer that has it, so update clients too.
- Fixed: a server went down when the database was closed or busy for some seconds during a render.
- Fixed: WebVTT files with a header, notes, styles or regions can be imported.
- Fixed: Studio refused to move a subtitle behind the next one.
- Fixed: labels and captions at the same place covered each other when they shared some time. Now they stand below each
  other, labels in their order and captions at the bottom.
- Fixed: somebody who joined an organization no longer saw the films from before, and their links gave 404. Their own
  films are private to them as before. An agent for the organization does not see them.
- Fixed: Studio and the compact editor lost typed text when an answer came in: a half-written note, a caption, the
  properties of a clip or a title. It now stays with its film until it is saved.
- Fixed: Delete in Studio could remove another shot after an agent changed the cut. The selection follows its clip, and
  if that is gone or changed, nothing is selected and Studio says so.
- Fixed: a late answer switched Studio back to the film from before.
- Fixed: pressing again after a lost answer, or a double click, made two comments, projects or files. Uploads over HTTP
  take an `operationKey` in the query for this. The same words at another moment are another comment.
- Fixed: `inspect_frame` and `inspect_media` failed in the last moments of a film. They now give the picture that a
  player shows at that time, where they gave the next one before.
- Fixed: a film of 180 seconds could sometimes not be split.
- Fixed: the search for titles ignores capitals in every alphabet, so "école" finds "École".
- Fixed: a player that asks for the last bytes of a file gets them.
- Fixed: the server did not stop while somebody had sent only half of a request, and was killed before Agent Access heard
  what agents did last.
- Releases have a package to install, `agent-video-sdk-0.3.0.tgz`, with the client, the server and the engine.
- The server needs Node 26. An existing database is upgraded when it starts, so copy it first.

## 0.2.0

- Render jobs, their leases and the answers to retried requests are kept in the database.
- Studio in chat apps has an address that changes with its version, and saved revisions can be linked to.
