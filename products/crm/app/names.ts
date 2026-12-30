import {
  Building2,
  ChartNoAxesCombined,
  Columns3,
  LayoutDashboard,
  MessageSquare,
  SquareCheckBig,
  Users,
} from "lucide-react";
import type { Kind, Row, Workspace } from "../src/client.ts";

export const labels = {
  Today: "Today",
  people: "People",
  companies: "Companies",
  deals: "Pipeline",
  interactions: "Interactions",
  tasks: "Follow-ups",
  Reports: "Reports",
};
export type Page = keyof typeof labels;
export const pages = [
  "Today",
  "people",
  "companies",
  "deals",
  "interactions",
  "tasks",
  "Reports",
] as const satisfies Page[];
export const singular = {
  people: "person",
  companies: "company",
  deals: "deal",
  interactions: "interaction",
  tasks: "follow-up",
};
export const icons = {
  Today: LayoutDashboard,
  people: Users,
  companies: Building2,
  deals: Columns3,
  interactions: MessageSquare,
  tasks: SquareCheckBig,
  Reports: ChartNoAxesCombined,
};

/** A record that knows its kind. */
export type Item = { [K in Kind]: { kind: K; record: Row<K> } }[Kind];
export const itemsOf = (w: Workspace): Item[] => [
  ...w.companies.map((record) => ({ kind: "companies" as const, record })),
  ...w.people.map((record) => ({ kind: "people" as const, record })),
  ...w.deals.map((record) => ({ kind: "deals" as const, record })),
  ...w.interactions.map((record) => ({
    kind: "interactions" as const,
    record,
  })),
  ...w.tasks.map((record) => ({ kind: "tasks" as const, record })),
];

type FieldOf<T> = T extends unknown ? keyof T : never;
type ValueOf<T, F> = T extends unknown
  ? F extends keyof T
    ? T[F]
    : never
  : never;
/** The fields of records of every kind, each of them optional. Any record fits, and so does the start of one. */
export type Draft = {
  [F in FieldOf<Row<Kind>>]?: ValueOf<Row<Kind>, F> | undefined;
};

/** What the form is open for: a record, or a new one that starts with what is in the draft. */
export type Editing = {
  [K in Kind]: { kind: K; record?: Row<K>; draft: Draft };
}[Kind];

const nameless = <T extends { name: string }>(items: T[]): T[] =>
  items.map((item) => ({ ...item, name: "•••" }));
/** For a form that stays after the session ended: every choice is still there, and none says who or what it is. */
export const withoutNames = (w: Workspace): Workspace => ({
  ...w,
  companies: nameless(w.companies),
  people: nameless(w.people),
  deals: nameless(w.deals),
  members: nameless(w.members),
});
