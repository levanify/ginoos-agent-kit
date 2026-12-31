/** Who sent a request: with Agent Access, and in a CRM of one computer that runs without it. */
import {
  type AgentIdentity,
  type Identity,
  People,
  traceOf,
} from "@agent-access/client/effect";
import { type Done, Respond } from "@agent-kit/product/effect";
import { Context, Effect, Layer, Redacted, Result } from "effect";
import { Crm } from "./crm.ts";
import { away, Directory, OUTSIDE } from "./directory.ts";
import { Forbidden, SignedOut, Unauthorized } from "./errors.ts";
import { membersIn } from "./members.ts";
import {
  Caller,
  Door,
  LOCAL,
  OrganizationId,
  type Session,
  type Shut,
} from "./session.ts";
import { Stored } from "./stored.ts";

const bearer = (request: Request) =>
  /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
const agentOf = (who: Identity | AgentIdentity): AgentIdentity | null =>
  "agent" in who ? who : null;
const forAgents = (request: Request) =>
  new URL(request.url).pathname === "/mcp";
/** `headers` tell an agent how to sign in. */
const unauthorized = (message: string, given: HeadersInit) => {
  const headers = new Headers(given);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return new Respond({
    response: new Response(
      JSON.stringify({ error: message, code: "unauthorized" }),
      { status: 401, headers },
    ),
  });
};
const calling = (crm: Crm["Service"], session: Effect.Effect<Session, Shut>) =>
  Effect.map(
    // A list of tools asks for each of them whether the member may write.
    Effect.cached(Effect.flatMap(session, crm.memberOf)),
    (member) => Context.make(Caller, { session, member }),
  );

/** The organization in which they work with this request. */
function organizationOf(
  who: Identity | AgentIdentity,
  asked: string | null,
): Result.Result<OrganizationId, Forbidden> {
  const agent = agentOf(who);
  const id = asked ?? (agent ? agent.organization : who.organizations[0]?.id);
  const belongs =
    who.organizations.some((organization) => organization.id === id) &&
    who.principals.includes(`organization:${id}`);
  if (!id || !belongs || (agent && agent.organization !== id))
    return Result.fail(new Forbidden({ message: OUTSIDE }));
  // A pass for somebody's personal products does not open what belongs to their organization.
  if (agent && (!agent.scopes.includes("read") || agent.kit?.personal))
    return Result.fail(
      new Forbidden({
        message: "Allow this agent to read CRM in Agent Access.",
      }),
    );
  return Result.succeed(OrganizationId.make(id));
}

/**
 * With Agent Access: everybody in an organization is a member of its CRM from their first request. A person
 * may write. An agent may do what its scopes say, and only in the organization it was allowed for.
 */
export const accessDoor = (origin: string) =>
  Layer.effect(
    Door,
    Effect.gen(function* () {
      const people = yield* People;
      const directory = yield* Directory;
      const crm = yield* Crm;
      const absent = {
        AccessRefused: () => Effect.fail(away()),
        AccessUnreachable: () => Effect.fail(away()),
      };
      const personOf = (request: Request) =>
        Effect.catchTags(people.who(request), absent);
      const agentIn = (request: Request) =>
        Effect.catchTags(people.agent(request), {
          ...absent,
          Respond: ({ response }) =>
            Effect.fail(
              unauthorized(
                "Connect this agent again in Agent Access.",
                response.headers,
              ),
            ),
        });
      return Door.of({
        page: Effect.fn("Door.page")(function* (request) {
          const handled = yield* people.handle(request);
          if (handled) return handled;
          if (new URL(request.url).pathname !== "/") return null;
          return (yield* personOf(request)) ? null : people.ask(request);
        }),
        enter: Effect.fn("Door.enter")(function* (request) {
          const isAgent =
            forAgents(request) || request.headers.has("authorization");
          const who = isAgent
            ? yield* agentIn(request)
            : yield* personOf(request);
          if (!who) return yield* new SignedOut({ message: "Sign in again." });
          if (
            !isAgent &&
            request.method !== "GET" &&
            request.headers.get("origin") !== origin
          )
            return yield* new Forbidden({
              message: "Cross-origin request refused",
            });

          const organization = yield* Effect.fromResult(
            organizationOf(who, request.headers.get("x-organization")),
          );
          const member = yield* directory.memberOf(organization, who.person.id);
          const agent = agentOf(who);
          const trace = traceOf(request);
          const via = !forAgents(request) ? "api" : agent?.kit ? "kit" : "mcp";
          const session: Session = {
            organization,
            member,
            write: !agent || agent.scopes.includes("write"),
            via,
            ...(agent && {
              agent: { id: agent.agent.id, ...(trace && { trace }) },
            }),
          };
          return {
            me: {
              organization,
              organizations: who.organizations.map(({ id, name }) => ({
                id,
                name,
              })),
            },
            kit: via === "kit",
            scopes: agent ? agent.scopes : people.scopes,
            services: yield* calling(crm, Effect.succeed(session)),
            ...(agent && {
              record: ({ item, ...done }: Done) =>
                people.record(agent, { ...done, item: item ?? null, trace }),
            }),
          };
        }),
      });
    }),
  );

const EVERYTHING = ["read", "write"];
/** The member whose token this is. */
const byToken = Effect.fn("Door.byToken")(function* (
  stored: Stored["Service"],
  token: Redacted.Redacted,
) {
  const member = yield* stored
    .of(LOCAL)
    .read((rows) => membersIn(rows).ofToken(token));
  return (
    member ??
    (yield* new Unauthorized({ message: "A valid CRM token is required" }))
  );
});
/** Without Agent Access: one organization on one computer. Whoever has a member's token is that member. */
export const localDoor = Layer.effect(
  Door,
  Effect.gen(function* () {
    const stored = yield* Stored;
    const crm = yield* Crm;
    return Door.of({
      page: () => Effect.succeed(null),
      enter: Effect.fn("Door.enter")(function* (request) {
        const token = Redacted.make(bearer(request) ?? "");
        const member = yield* Effect.catchTag(
          byToken(stored, token),
          "Unauthorized",
          ({ message }) =>
            Effect.fail(
              unauthorized(message, { "www-authenticate": "Bearer" }),
            ),
        );
        const session: Session = {
          organization: LOCAL,
          member,
          write: true,
          via: forAgents(request) ? "mcp" : "api",
        };
        return {
          me: {
            organization: LOCAL,
            organizations: [{ id: LOCAL, name: "This computer" }],
          },
          kit: false,
          scopes: EVERYTHING,
          services: yield* calling(crm, Effect.succeed(session)),
        };
      }),
    });
  }),
);
/**
 * An agent on the same computer, which has the token of a member. The token is looked up for every request,
 * because it can be revoked while the connection lasts.
 */
export const throughToken = Effect.fn("Door.throughToken")(function* (
  token: Redacted.Redacted,
) {
  const stored = yield* Stored;
  const crm = yield* Crm;
  const session = Effect.map(byToken(stored, token), (member): Session => ({
    ...{ organization: LOCAL, member },
    ...{ write: true, via: "mcp" },
  }));
  return { scopes: EVERYTHING, services: yield* calling(crm, session) };
});
