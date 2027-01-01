/** What comes with every call: who asks, and where this server is. */
import type { CallerShape } from "@agent-access/client/effect";
import { Context } from "effect";

/** A person in the browser, or an agent for a person, and the organization that they work in now. */
export interface ActorShape extends CallerShape {
  readonly organization: string;
}
export class Actor extends Context.Service<Actor, ActorShape>()("agent-notes/actor") {}

/** The address at which people and agents reach this server. */
export class Site extends Context.Service<Site, { readonly origin: string }>()(
  "agent-notes/actor/Site",
) {}
