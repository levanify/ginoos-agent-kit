import type { Filter, Project } from "../src/model.js";
import type { Me, Space } from "./api.js";
import type { Icon } from "./icons.js";

export const tabs = {
  Board: "Columns3",
  List: "List",
  Backlog: "Inbox",
  Schedule: "CalendarDays",
  Cycles: "RefreshCw",
  Insights: "ChartNoAxesColumn",
} as const satisfies Record<string, Icon>;
export type Tab = keyof typeof tabs;

/** What the page shows. `workspace.ts` loads it, and the views only read it. */
export interface State {
  me: Me;
  organization: string;
  space: Space;
  project: Project | undefined;
  /** The project as it was when the dialog opened. What it saves is about that revision. */
  editing: Project | undefined;
  /** The key of the project to stay with. */
  current: string;
  tab: Tab;
  filter: Filter;
}
export const state: State = {
  me: { organizations: [], connecting: { address: "", page: null, key: null } },
  organization: "",
  space: {
    organization: "",
    delegated: false,
    actor: { id: "", name: "" },
    admin: false,
    write: false,
    members: [],
    directoryPartial: false,
    projects: [],
    unread: 0,
  },
  project: undefined,
  editing: undefined,
  current: "",
  tab: "Board",
  filter: {},
};
