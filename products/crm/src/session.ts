/** Who asks, in which organization, and through what. Only src/people.ts makes one from a request. */
import type { DatabaseError } from "@miso-agent-stack/database/effect";
import type { Entered as Let, Respond } from "@miso-agent-stack/product/effect";
import { Context, type Effect, Schema } from "effect";
import type { AccessAway, Forbidden, SignedOut, Unauthorized } from "./errors.ts";
import type { Me, Member } from "./model.ts";

export const OrganizationId = Schema.String.pipe(Schema.brand("OrganizationId"));
export type OrganizationId = typeof OrganizationId.Type;
/** The id of a member in one organization. The same person has another one in the next. */
export const MemberId = Schema.String.pipe(Schema.brand("MemberId"));
export type MemberId = typeof MemberId.Type;

export interface Session {
  readonly organization: OrganizationId;
  readonly member: MemberId;
  /** What the connection may do. A member who only views cannot write through any connection. */
  readonly write: boolean;
  /** Stands in the history of every change. */
  readonly via: "api" | "mcp" | "kit" | "demo";
  /** The agent that acts for the member. */
  readonly agent?: { readonly id: string; readonly trace?: string };
}
/** The one organization of a CRM that runs without Agent Access. */
export const LOCAL = OrganizationId.make("local");

/** Why somebody may not come in, or not any more. Or nobody can tell, because the database does not answer. */
export type Shut = Unauthorized | SignedOut | Forbidden | AccessAway | DatabaseError;
/** Whoever sent a request. It is asked at each use, because access can end while a program runs. */
export class Caller extends Context.Service<
  Caller,
  {
    readonly session: Effect.Effect<Session, Shut>;
    /** Who they are now, with what this connection lets them do. */
    readonly member: Effect.Effect<Member, Shut>;
  }
>()("agent-crm-sdk/session/Caller") {}

export interface Entered extends Let<Caller> {
  readonly me: Me;
  /** Whether Miso Agent Stack asks for them. */
  readonly kit: boolean;
}
/** Says who sent a request. There is one for a CRM with Agent Access and one for a CRM without. */
export class Door extends Context.Service<
  Door,
  {
    /** Answers the pages for signing in, and sends a browser there that has to. Null when it may go on. */
    readonly page: (request: Request) => Effect.Effect<Response | null, Shut>;
    /** The member who asks. `Respond` tells an agent how to sign in. */
    readonly enter: (request: Request) => Effect.Effect<Entered, Shut | Respond>;
  }
>()("agent-crm-sdk/session/Door") {}
