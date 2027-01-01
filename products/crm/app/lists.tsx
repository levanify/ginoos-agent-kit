/** The lists of src/views.tsx, with what a click on them does here. */
import type { Row, Workspace } from "../src/model.ts";
import { Queue, Timeline } from "../src/views.tsx";
import { tell } from "./store.ts";

export const Tasks = ({
  w,
  tasks,
}: {
  w: Workspace;
  tasks: Row<"tasks">[];
}) => (
  <Queue
    workspace={w}
    tasks={tasks}
    onOpen={(record) => tell({ is: "open", item: { kind: "tasks", record } })}
    onToggle={(task) => tell({ is: "toggle", task, key: crypto.randomUUID() })}
  />
);
export const Interactions = ({ items }: { items: Row<"interactions">[] }) => (
  <Timeline
    items={items}
    onOpen={(record) =>
      tell({ is: "open", item: { kind: "interactions", record } })
    }
  />
);
