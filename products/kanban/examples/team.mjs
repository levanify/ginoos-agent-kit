import { Kanban, report } from "agent-kanban-sdk";

// In an embedded application your trusted host supplies this session.
const ana = { id: "a", name: "Ana" };
const ben = { id: "b", name: "Ben" };
const db = await Kanban.open();
const session = {
  organization: "studio",
  actor: ana,
  members: [ana, ben],
  write: true,
  admin: false,
};
const team = db.for(session);
const created = await team.commit({
  project: "WEB",
  requestId: "initial-plan",
  expectedRevision: 0,
  edits: [
    { type: "createProject", name: "Website" },
    {
      type: "create",
      column: "todo",
      fields: {
        title: "Repair checkout on mobile",
        kind: "bug",
        assignee: ben.id,
        due: "2030-05-20",
        priority: "urgent",
        labels: ["checkout"],
        estimate: 3,
      },
    },
  ],
});

const teammate = db.for({ ...session, actor: ben });
const [notice] = await teammate.inbox();
if (!notice) throw Error("Ben was not told");
await teammate.commit({
  project: "WEB",
  expectedRevision: created.revision,
  edits: [
    { type: "move", task: notice.task, column: "doing" },
    { type: "comment", task: notice.task, body: "Reproduced on Safari." },
  ],
});
console.log(await team.search({ assignee: ben.id }));
console.log(report(await team.get("WEB")));
await db.close();
