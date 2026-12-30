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
  /** The session is over, or somebody else signed in. Only a new page ends that. */
  ended: boolean;
  organization: string;
  space: Space;
  project: Project | undefined;
  /** The name of everybody who is known here, by ID. */
  people: Map<string, string>;
  /** The key of the project to stay with. */
  current: string;
  tab: Tab;
  filter: Filter;
}
export const state: State = {
  me: {
    person: { id: "", name: "" },
    organizations: [],
    connecting: { address: "", page: null, key: null },
  },
  ended: false,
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
  people: new Map(),
  current: "",
  tab: "Board",
  filter: {},
};
