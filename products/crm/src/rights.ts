/** Who may see a record, and what of it nobody can change. Plain functions, so that each rule can be read and tried. */
import { Result } from "effect";
import { Forbidden, Invalid } from "./errors.ts";
import type { Member } from "./model.ts";

/** What decides who may see a record. */
export interface Guarded {
  readonly createdBy: string;
  readonly private?: boolean | undefined;
  readonly team?: readonly string[] | undefined;
  readonly dealIds?: readonly string[] | undefined;
}
/**
 * Something private is for its creator, a deal with a team for its creator and the team, and whatever belongs to deals
 * for those who see all of them. Attaching something restricted to a shared contact does not show it to more people.
 */
export function isVisible(
  record: Guarded,
  member: string,
  dealOf: (id: string) => Guarded | undefined,
): boolean {
  if (record.private && record.createdBy !== member) return false;
  if (
    record.team &&
    record.createdBy !== member &&
    !record.team.includes(member)
  )
    return false;
  return (record.dealIds ?? []).every((id) => {
    const deal = dealOf(id);
    return deal !== undefined && isVisible(deal, member, dealOf);
  });
}

/** Somebody who was removed a moment ago is out, and one who only reads through a connection is a viewer there. */
export const present = (
  member: Member | undefined,
  { write }: { readonly write: boolean },
): Result.Result<Member, Forbidden> =>
  !member || member.former
    ? Result.fail(
        new Forbidden({
          message: "You are not a member of this organization any more.",
        }),
      )
    : Result.succeed(write ? member : { ...member, role: "viewer" });

/** These stay as they were created, so that earlier versions never reach more people. */
const FIXED = [
  "team",
  "private",
  "dealIds",
  "interactionId",
  "pipeline",
] as const;
type Fixed = { readonly id: string } & {
  readonly [Field in (typeof FIXED)[number]]?: unknown;
};
export function unchanged(
  before: Fixed,
  now: Fixed,
): Result.Result<void, Invalid> {
  const field = FIXED.find(
    (each) => JSON.stringify(before[each]) !== JSON.stringify(now[each]),
  );
  return field
    ? Result.fail(
        new Invalid({
          message: `Cannot change ${field} on an existing record`,
        }),
      )
    : Result.void;
}
