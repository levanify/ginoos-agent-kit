# v0.6.0 · An unsure change says so · 2 January 2027

Agent Kanban is now in the repository [ginoos-agent-kit](https://github.com/levanify/ginoos-agent-kit), in the folder
`products/kanban`. New releases are there, under names such as `kanban-v1.2.3`. Older ones stay where they are.

- The page says after a minute that the server did not answer. Before, it waited for ever.
- An open page looks for changes of others with one request at a time. Before, it sent one more every 15 seconds to a
  server that said nothing.
- A change without an answer is shown as unsure. Saving it again does it once.
- A lost connection to the database is answered with 503 and "try again", also in the middle of a change that has several
  steps. It was a 500 before. An agent hears that a change is unconfirmed when nobody knows whether it was saved, and the
  page shows it as unsure.
- An idle connection to the server stays open for 250 seconds, which is longer than load balancers keep one. It was 5
  seconds, and then a load balancer in front of Kanban answered 502 now and then. When the server stops, they close at once.
- For programs with Effect: the methods of a `Workspace` can fail with `DatabaseUnavailable` and the other
  errors of the database, which were defects before. For programs with promises nothing changes.

# v0.5.1 · Empty settings are not set · 1 January 2027

Kanban starts for one person with a temporary key when `AGENT_ACCESS_URL`, `AGENT_ACCESS_ID` and `AGENT_ACCESS_SECRET` are there and empty, as in a `.env` file that nobody filled in. It refused to start until now. One of them that is filled in alone is still a mistake that ends the start.

Nothing else changes, so you can go back to v0.5.0 at any time.

# v0.5.0 · Built with Effect · 1 January 2027

Kanban is built with Effect now. The tools, the addresses, the board and the database stay as they were.

**What breaks, for programs that use the SDK:**

- `change`, `edit`, `filters`, `id` and `key` are no longer Zod schemas. They are objects with only `parse` and `safeParse`, so `extend`, `optional` and `z.infer` do not work with them. Use the types `Change`, `Edit` and `Filter` in place of `z.infer`.
- What does not fit gives a `KanbanError` with the code `invalid`, as every other refusal. It was a `ZodError`, so look at `error.code` in place of `error.issues`. `safeParse` lists the `problems`.
- Zod, Hono and the MCP SDK are no longer installed with this package. If your program uses one of them, install it yourself.

**What is answered in another way, all of it to requests that are wrong:**

- HTTP: a request that is too large is answered in JSON, as every other refusal. The status is still 413.
- MCP: arguments that are no object are refused by the tool, with a text that an agent can read. They were a protocol error. A resource without a name, and a body that is no message, have the code that the protocol gives for it.

**To upgrade:** update Agent Access to 0.5.1 first, because it repairs a security fault, then Agent Kit, then this. Stop the server, copy the database, install the package and start it again. The database does not change. To go back, start v0.4.0 with the same database. It has the older client of Agent Access, without the repair.

**What is better:**

- The client of Agent Access is 0.5.1. When somebody proves that an address is theirs, a session here that another person had opened for it ends at once.
- The page loads faster: its program is 45 KB. It was 495 KB.
- A second click on a button that moves or archives something waits for the first one.
- A wrong setting is named in one line, all of them at once, in place of a stack trace.
- SDK: `agent-kanban-sdk/effect` is new, for programs with Effect. Everything in `agent-kanban-sdk` keeps its name and gives the same promises.

**Known limits:**

- An installation is larger: 143 MB with everything that it needs. It was 57 MB.
- The server takes a little longer for each request. On a busy computer a read took about 6 ms and a change about 11 ms. In v0.4.0 it was 4 and 7 ms.
- A server that stops, or `close()`, waits about ten seconds at most for what is under way. What is not done by then is given up, and it may have been saved. If the change had a `requestId`, send it again with the same one: it is done only once. If not, look first.
- A folder is for one process, as before. Several need `DATABASE_URL`.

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
