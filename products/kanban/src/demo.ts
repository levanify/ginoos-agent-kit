/** What the board of `--demo` begins with. */
import type { Change, Edit, Task } from "./model.js";

/** `today` in milliseconds. */
export function demoBoard(today: number, person = "me"): Change {
  const date = (offset: number) =>
    new Date(today + 86400000 * offset).toISOString().slice(0, 10);
  const edits: Edit[] = [
    {
      type: "createProject",
      name: "Product launch",
      description: "Prepare the team and the product for public beta.",
    },
    {
      type: "saveCycle",
      cycle: {
        id: "beta",
        name: "Beta release",
        start: date(-5),
        end: date(9),
      },
    },
  ];
  function card(
    column: string,
    title: string,
    label: string,
    priority: Task["priority"],
    due: number,
    steps: string[] = [],
    kind: Task["kind"] = "task",
  ) {
    edits.push({
      type: "create",
      column,
      fields: {
        title,
        kind,
        labels: [label],
        priority,
        due: date(due),
        estimate: steps.length || 2,
        cycle: column === "backlog" ? null : "beta",
        assignee: edits.length % 3 ? person : null,
        checklist: steps.map((title, i) => ({
          title,
          done: column === "done" || i === 0,
        })),
      },
    });
  }
  card(
    "todo",
    "Design the mobile onboarding flow",
    "Design",
    "high",
    3,
    ["Map first session", "Prototype screens", "Test on phone"],
    "story",
  );
  card("todo", "Write launch email sequence", "Marketing", "medium", 6);
  card("todo", "Audit keyboard navigation", "Engineering", "low", 8);
  card("doing", "Build the pricing page", "Engineering", "urgent", 1, [
    "Plan tiers",
    "Wire billing",
    "Confirm redirects",
    "Test trials",
  ]);
  card("doing", "Refine the product tour", "Design", "high", 4);
  card("doing", "Invite the first beta cohort", "Research", "medium", 5);
  card(
    "review",
    "Fix expired invite links",
    "Engineering",
    "high",
    2,
    [],
    "bug",
  );
  card("review", "Update brand guidelines", "Design", "medium", 3, [
    "Logo use",
    "Color contrast",
  ]);
  card("done", "Publish the waitlist page", "Marketing", "high", -2);
  card("done", "Interview early adopters", "Research", "medium", -3, [
    "Schedule calls",
    "Summarize feedback",
  ]);
  card("done", "Set up error tracking", "Engineering", "low", -5);
  card("backlog", "Explore team templates", "Research", "none", 21);
  edits.push({
    type: "comment",
    task: "BETA-4",
    body: "Check the free trial flow on mobile before review.",
  });
  return { project: "BETA", edits };
}
