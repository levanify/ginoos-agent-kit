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
