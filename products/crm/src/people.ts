import type { AgentIdentity, Identity, People } from "@agent-access/client";
import type { Database } from "./database.ts";
import { CrmError, refuse } from "./errors.ts";
import { LOCAL, Members } from "./members.ts";
import type { Me } from "./schema.ts";
import type { Session } from "./session.ts";

export type Entered = { session: Session; me: Me };
/** Says who sent a request. There is one for a CRM with Agent Access and one for a CRM without. */
export interface Door {
  /** Answers the pages for signing in, and sends a browser there that has to. Null when it may go on. */
  page(request: Request): Promise<Response | null>;
  /** The member who asks, or the answer that tells an agent how to sign in. */
  enter(request: Request): Promise<Entered | Response>;
}
const bearer = (request: Request) =>
  /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
const agentOf = (who: Identity | AgentIdentity): AgentIdentity | null =>
  "agent" in who ? who : null;
const forAgents = (request: Request) =>
  new URL(request.url).pathname === "/mcp";
const unauthorized = (message: string, headers: Headers) => {
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return new Response(
    JSON.stringify({ error: message, code: "unauthorized" }),
    {
      status: 401,
      headers,
    },
  );
};

/**
 * With Agent Access: everybody in an organization is a member of its CRM from their first request. A person
 * may write. An agent may do what its scopes say, and only in the organization it was allowed for.
 */
export function accessDoor(db: Database, people: People, origin: string): Door {
  return {
    async page(request) {
      const handled = await people.handle(request);
      if (handled) return handled;
      if (new URL(request.url).pathname !== "/") return null;
      return (await people.who(request)) ? null : people.ask(request);
    },
    async enter(request) {
      const asAgent =
        forAgents(request) || request.headers.has("authorization");
      const who = asAgent
        ? await people.agent(request)
        : await people.who(request);
      if (who instanceof Response)
        return unauthorized(
          "Connect this agent again in Agent Access.",
          new Headers(who.headers),
        );
      if (!who) refuse("signed_out", "Sign in again.");
      if (
        !asAgent &&
        request.method !== "GET" &&
        request.headers.get("origin") !== origin
      )
        refuse("forbidden", "Cross-origin request refused");

      const organization = organizationOf(
        who,
        request.headers.get("x-organization"),
      );
      const members = new Members(db.of(organization));
      const { everybody, complete } = await directory(people, organization);
      // The directory is newer than what Agent Access told this server about the person a minute ago.
      if (complete && !everybody.some(({ id }) => id === who.person.id))
        refuse("forbidden", OUTSIDE);
      db.transaction("write", () =>
        members.follow(
          complete ? everybody : [...everybody, who.person],
          complete,
        ),
      );
      const member = members.ofPerson(who.person.id);
      if (!member) refuse("forbidden", OUTSIDE);
      const agent = agentOf(who);
      const trace = request.headers.get("x-kit-trace") ?? "";
      return {
        session: {
          organization,
          member,
          write: !agent || agent.scopes.includes("write"),
          via: !forAgents(request) ? "api" : agent?.kit ? "kit" : "mcp",
          ...(agent && {
            agent: { id: agent.agent.id, ...(TRACE.test(trace) && { trace }) },
          }),
        },
        me: {
          organization,
          organizations: who.organizations.map(({ id, name }) => ({
            id,
            name,
          })),
        },
      };
    },
  };
}
const OUTSIDE = "Choose an organization in Agent Access that you belong to.";
const TRACE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function organizationOf(
  who: Identity | AgentIdentity,
  asked: string | null,
): string {
  const agent = agentOf(who);
  const id = asked ?? (agent ? agent.organization : who.organizations[0]?.id);
  const belongs =
    who.organizations.some((organization) => organization.id === id) &&
    who.principals.includes(`organization:${id}`);
  if (!id || !belongs || (agent && agent.organization !== id))
    refuse("forbidden", OUTSIDE);
  // A pass for somebody's personal products does not open what belongs to their organization.
  if (agent && (!agent.scopes.includes("read") || agent.kit?.personal))
    refuse("forbidden", "Allow this agent to read CRM in Agent Access.");
  return id;
}

async function directory(people: People, organization: string) {
  const everybody: { id: string; name: string }[] = [];
  for (;;) {
    const [page] = await people.call("members", {
      principals: [`organization:${organization}`],
      offset: everybody.length,
    });
    if (!page)
      throw new CrmError("unavailable", "Agent Access gave no members.");
    everybody.push(...page.people);
    if (!page.more || !page.people.length)
      return { everybody, complete: !page.more };
  }
}

/** Without Agent Access: one organization on one computer. Whoever has a member's token is that member. */
export function localDoor(db: Database): Door {
  const members = new Members(db.of(LOCAL));
  return {
    page: async () => null,
    async enter(request) {
      const member = members.ofToken(bearer(request) ?? "");
      if (!member)
        return unauthorized(
          "A valid CRM token is required",
          new Headers({ "www-authenticate": "Bearer" }),
        );
      return {
        session: {
          organization: LOCAL,
          member,
          write: true,
          via: forAgents(request) ? "mcp" : "api",
        },
        me: {
          organization: LOCAL,
          organizations: [{ id: LOCAL, name: "This computer" }],
        },
      };
    },
  };
}
