# v0.3.0 · Fast in large organizations

- An edit asks Agent Access only about the people in it. Before, every request read the whole directory.
- What agents did in Kanban is listed in Agent Access: the tool, how it ended and the ID of the project or task, and no text.
- The board in a chat works under any name that Agent Kit gives to Kanban.
- A request that is too large gets the status 413. It was 500.
- The server finishes what is under way when it is told to stop.
- The SDK has `concerns(change)`: the IDs of everybody whom a change can assign or notify. Names, inputs and results of all tools are the same, and so is the database.
- The default port is 4610, because Agent Kit uses 4600. If people or agents use the old address, set `PORT=4600`.
- The server needs Node 26. The licence is Apache-2.0.

To upgrade, stop the server, copy the database, install the package and start it again. Going back to v0.2.0 needs no change to the database.
