/** The same calculations for a page or a program of somebody else, which asks its own clock. */
import { DateTime } from "effect";
import type { Row } from "./model.ts";
import { dayAt, openAt } from "./rules.ts";

const now = () => DateTime.toDateUtc(DateTime.nowUnsafe());
export const day = (offset = 0, zone?: string): string =>
  dayAt(now(), offset, zone);
export const openTasks = (tasks: Row<"tasks">[]): Row<"tasks">[] =>
  openAt(now(), tasks);
