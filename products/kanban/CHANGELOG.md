# Unreleased

Kanban is built with Effect now. The tools, the addresses, the board and the database are the same, and there is nothing to do for an upgrade. To go back, start v0.4.0 with the same database.

- SDK: `agent-kanban-sdk/effect` is new, for programs with Effect. Everything in `agent-kanban-sdk` keeps its name and gives the same promises.
- SDK: `change`, `edit`, `filters`, `id` and `key` are no longer Zod schemas. They are objects with only `parse` and `safeParse`, so `extend`, `optional` and `z.infer` do not work with them. What does not fit gives a `KanbanError` with the code `invalid`, as every other refusal. It was a `ZodError`.
- SDK: Zod, Hono and the MCP SDK are no longer installed with this package.
- HTTP: a request that is too large is answered in JSON, as every other refusal. The status is still 413.
- MCP: arguments that are no object are refused by the tool, with a text that an agent can read. They were a protocol error. A resource without a name, and a body that is no message, have the code that the protocol gives for it.
- A wrong setting is named in one line, all of them at once, in place of a stack trace.
- The page loads faster: its program is 45 KB. It was 495 KB.
- A second click on a button that moves or archives something waits for the first one.

# v0.4.0 · Postgres, built in or on your server

- The boards are in Postgres. Without a setting it is built in, as SQLite was, and there is nothing to install.
- With `DATABASE_URL` they are on your own Postgres server, and several copies of Kanban can share it. `DATABASE_POOL` limits the connections of each.
- Rules in the database keep each organization to its own rows, also if a query forgets to.
- There is a `Dockerfile`, and `GET /healthz` says whether the database answers.
- SDK: `await Kanban.open(place)` takes the place of `new Kanban(place)`, and everything that a workspace does gives a promise. Write `await` before each call. `:memory:` still works.
- SDK: `db.ping()` is new, and so is `asked` in a session: with it, a commit is refused when it concerns somebody whom you did not look up.
- SDK: `inbox(before)` refuses what is not a whole number. It gave nothing or rounded.
- Only one process can use a folder. Two servers, or a server and a script with the SDK, worked on one SQLite file before. They need `DATABASE_URL` now.

The tools, the addresses and their answers are the same.

To upgrade, stop the server, copy the database, install the package and start it again. The SQLite file moves by itself at the first start, into the folder `<file>.postgres` beside it, and stays as it was. To move it to a server, set `DATABASE_URL`, and `SQLITE_FILE` to the old file, for the first start. To go back to v0.3.0, start that version with the old file. It does not have what was changed since.

# v0.3.0 · Fast in large organizations

- An edit asks Agent Access only about the people in it. Before, every request read the whole directory.
- What agents did in Kanban is listed in Agent Access: the tool, how it ended and the ID of the project or task, and no text.
- The board in a chat works under any name that Agent Kit gives to Kanban.
- A request that is too large gets the status 413. It was 500.
- The server finishes what is under way when it is told to stop, for at most a few seconds.
- The SDK has `concerns(change)`: the IDs of everybody whom a change can assign or notify. The database is the same.
- `search` leaves out the description, comments, checklist, links and references of a task, because an agent reads all that it gets. `task` and `project` have them. The other tools take and return the same as before, and so does the SDK.
- A form saves only what was changed in it, also when somebody else changed the project meanwhile. If both changed the same field, it shows both and lets you choose. Before, it could not be saved, and it split labels with a comma.
- A save whose answer was lost can be sent again and is done once. Before, it made a second task or comment.
- An answer that comes late no longer closes or fills a form that was opened meanwhile.
- A form stays when the session ends. Sign in again in another tab and save it. It is saved only for the person who opened it.
- A task of another project opens from My tasks. Cards there no longer count comments and checklist items.
- In organizations with more than 1,000 people, everybody on a board has their name. Some were shown as a former member.
- When Agent Access cannot be reached, the message says so, and that nothing was changed. The status is 502. It was 500.
- A link can be any http or https address, also in an own network, such as `http://wiki/page`.
- A new project with a key that is taken says so.
- The default port is 4610, because Agent Kit uses 4600. If people or agents use the old address, set `PORT=4600`.
- The server needs Node 26. The licence is Apache-2.0.

Upgrade Agent Kit first. The board in a chat learns the names of its tools from a tag that only the new Agent Kit writes, so with an older one its calls fail.

To upgrade, stop the server, copy the database, install the package and start it again. Going back to v0.2.0 needs no change to the database.
