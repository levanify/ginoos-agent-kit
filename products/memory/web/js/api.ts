/** Every call to the server. The session cookie is HttpOnly, so no token is ever readable here. */
import type {
  BriefResult,
  Client,
  ClientChange,
  Connecting,
  ErasureReceipt,
  EventRecord,
  Fact,
  FactChange,
  Item,
  Me,
  RecallResult,
  SessionSummary,
  Stats,
} from "../../src/types.js";
import { search, type Query } from "./logic.js";
import type { Mode } from "./model.js";

/** An expected failure, in words for the reader. Its cause is the code. */
export const failure = (code: string, message: string) => new Error(message, { cause: code });

const id = encodeURIComponent;

/** In milliseconds. Distilling asks a model again and again, and a large import takes its time. */
const LONGEST = { read: 60_000, change: 10 * 60_000 };
const inside = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
/** What the server says of a refusal. Something in between, such as a proxy, says nothing. */
const said = (answer: unknown, name: "code" | "message"): string | undefined => {
  const words = inside(inside(answer, "error"), name);
  return typeof words === "string" ? words : undefined;
};
const isLate = (e: unknown) => e instanceof DOMException && e.name === "TimeoutError";

/** `organization`: whose memory all of it is about, or null for what is only the person's. */
export function apiFor(organization: string | null) {
  /** What comes back is what docs/http-api.md says: the server that sends this page answers. */
  async function call<A>(
    method: string,
    path: string,
    { query = {}, body }: { query?: Query; body?: object } = {},
  ): Promise<A> {
    const isRead = method === "GET";
    const late = () =>
      failure(
        "offline",
        `Your memory server did not answer in time. ${isRead ? "Try again." : "What you asked may still be done, so look before you try again."}`,
      );
    const response = await fetch(`/v1${path}${search(query, organization)}`, {
      method,
      credentials: "same-origin",
      signal: AbortSignal.timeout(isRead ? LONGEST.read : LONGEST.change),
      ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    }).catch((e) => {
      throw isLate(e)
        ? late()
        : failure(
            "offline",
            "Cannot reach your memory server. Check that it is running, then try again.",
          );
    });
    // An answer can also stop in the middle.
    const data: unknown = await response.json().catch((e) => {
      if (isLate(e)) throw late();
      return null;
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server that sent this page says what the types say, which the tests of the contract show
    if (response.ok) return (data ?? {}) as A;
    throw failure(
      said(data, "code") ?? (response.status === 401 ? "unauthorized" : "server"),
      said(data, "message") ?? `The server answered with an error (${response.status}).`,
    );
  }
  return {
    me: () => call<Me>("GET", "/me"),
    async signOut(): Promise<void> {
      const { ok } = await fetch("/access/signout", {
        method: "POST",
        signal: AbortSignal.timeout(LONGEST.read),
      }).catch((e) => {
        if (isLate(e))
          throw failure(
            "offline",
            "You may still be signed in, because the server did not answer. Try again.",
          );
        return { ok: false };
      });
      if (!ok)
        throw failure(
          "offline",
          "You are still signed in, because the server could not be reached. Try again.",
        );
    },
    connecting: () => call<Connecting>("GET", "/connecting"),

    facts: (query: Query) => call<{ facts: Fact[]; total: number }>("GET", "/facts", { query }),
    item: (itemId: string) => call<Item>("GET", `/items/${id(itemId)}`),
    updateFact: (factId: string, body: FactChange) =>
      call<{ fact: Fact }>("PATCH", `/facts/${id(factId)}`, { body }),
    forgetFact: (factId: string) => call<{ fact: Fact }>("POST", `/facts/${id(factId)}/archive`),
    eraseFact: (factId: string, sources: boolean) =>
      call<ErasureReceipt>("DELETE", `/facts/${id(factId)}`, {
        query: { sources: sources || undefined },
      }),

    sessions: (query: Query) =>
      call<{ sessions: SessionSummary[]; total: number }>("GET", "/sessions", { query }),
    async sessionEvents(platform: string, session: string): Promise<EventRecord[]> {
      const events: EventRecord[] = [];
      for (;;) {
        const page = await call<{ events: EventRecord[] }>("GET", "/sessions/events", {
          query: { platform, session, limit: 200, offset: events.length },
        });
        events.push(...page.events);
        if (page.events.length < 200) return events;
      }
    },
    eraseSession: (platform: string, session: string) =>
      call<ErasureReceipt>("DELETE", "/sessions", { query: { platform, session } }),
    eraseEvent: (eventId: string) => call<ErasureReceipt>("DELETE", `/events/${id(eventId)}`),

    recall: (body: { query: string; mode: Mode; project: string | undefined }) =>
      call<RecallResult>("POST", "/recall", { body }),
    brief: (project: string) => call<BriefResult>("GET", "/brief", { query: { project } }),

    clients: async () => (await call<{ clients: Client[] }>("GET", "/clients")).clients,
    updateClient: (clientId: string, body: ClientChange) =>
      call<{ client: Client }>("PATCH", `/clients/${id(clientId)}`, { body }),

    stats: () => call<Stats>("GET", "/stats"),
    consolidate: () => call<{ events: number; facts: number }>("POST", "/consolidate"),
    putBack: (records: readonly object[]) =>
      call<{ stored: number; facts: number }>("POST", "/import", {
        body: { platform: "agent-memory", records },
      }),
  };
}
export type Api = ReturnType<typeof apiFor>;
