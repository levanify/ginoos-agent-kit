/** Who asks: a person in the browser, or an agent for a person. */
import { type CallerShape, Principal } from "@agent-access/client/effect";
import { Context, Schema } from "effect";

const Named = Schema.Struct({ id: Schema.String });
/**
 * What decides which projects somebody reaches. A render that waits keeps it, so it has IDs and nothing else.
 * Without an organization it is their own work, and without an agent a person at a page.
 */
export const Reach = Schema.Struct({
  person: Named,
  organization: Schema.NullOr(Schema.String),
  principals: Schema.Array(Principal),
  agent: Schema.NullOr(Named),
  /** Of the call in Kit, if it came from there. */
  trace: Schema.NullOr(Schema.String),
});
export type Reach = typeof Reach.Type;

export interface ActorShape extends Omit<CallerShape, "identity"> {
  readonly trace: string | null;
}
/** Only what enters through a door has one. */
export class Actor extends Context.Service<Actor, ActorShape>()("@agent-video/sdk/actor") {}

export const reachOf = ({ person, organization, principals, agent, trace }: Reach): Reach => ({
  ...{ person: { id: person.id }, organization, principals, trace },
  agent: agent && { id: agent.id },
});
/** People reach their own work from everywhere. An agent does only if it was let in without an organization. */
export const reachesOwn = ({ agent, organization }: Reach) => !agent || organization === null;
/** As it stands beside a revision or a note. */
export const nameOf = ({ person, agent }: ActorShape) =>
  person.name + (agent ? " via " + agent.name : "");
