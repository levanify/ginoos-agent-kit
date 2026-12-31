/** Calculations with records. The time comes in as a value. */
import type { Links, Row } from "./model.ts";

export const linksOf = (record: Links): string[] =>
  [
    record.companyId,
    record.interactionId,
    ...(record.personIds ?? []),
    ...(record.companyIds ?? []),
    ...(record.dealIds ?? []),
    ...(record.roles ?? []).map((role) => role.personId),
  ].filter((id) => typeof id === "string");

/** The date in a time zone, some days from `now`. */
export function dayAt(now: Date, offset = 0, zone?: string): string {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(Date.parse(local) + 86400000 * offset)
    .toISOString()
    .slice(0, 10);
}
/** What there is to do, by date and then priority. */
export const openAt = (now: Date, tasks: Row<"tasks">[]): Row<"tasks">[] =>
  tasks
    .filter(
      (task) =>
        task.status !== "Done" &&
        (!task.snoozeUntil || task.snoozeUntil <= dayAt(now, 0, task.timeZone)),
    )
    .sort(
      (a, b) =>
        a.due.localeCompare(b.due) ||
        Number(b.priority === "High") - Number(a.priority === "High"),
    );
