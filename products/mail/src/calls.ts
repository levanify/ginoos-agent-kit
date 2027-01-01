// The addresses of the server and what each one takes, once for both SDKs.
import type * as Mail from "./types.ts";

/** How a client gives an answer: as a promise, or as an effect. TypeScript fills in `Answer`. */
export interface Way {
  readonly Answer: unknown;
  readonly Given: unknown;
}
export type Given<W extends Way, Answer> = (W & { readonly Answer: Answer })["Given"];
/** Asks `/api/<path>`: a GET without a body, else a POST. */
export type Send<W extends Way> = <Answer>(path: string, body?: unknown) => Given<W, Answer>;

export function callsOf<W extends Way>(send: Send<W>) {
  return {
    overview: () => send<Mail.Overview>("overview"),
    connect: (provider: Mail.Provider, accountId?: string, organization?: string) =>
      send<{ url: string }>("connect", { provider, accountId, organization }),
    searchProvider: (term: string, accountId?: string) =>
      send<Mail.Page>("find", { term, accountId }),
    search: (query: Mail.Query = {}) => send<Mail.Page>("search", query),
    account: (id: string) => {
      const act = <Answer>(op: string, params: unknown = {}) =>
        send<Answer>(encodeURIComponent(id) + "/" + op, params);
      return {
        settings: (name: string, signature: string) =>
          act<Mail.Account>("settings", { name, signature }),
        disconnect: () => act<{ ok: true }>("disconnect"),
        sync: () => act<Mail.Account>("sync"),
        open: (messageId: string) => act<Mail.Detail>("open", { messageId }),
        thread: (thread: string) => act<Mail.Message[]>("thread", { thread }),
        update: (ids: string[], action: Mail.Action) =>
          act<{ id: string; error?: string }[]>("update", { ids, action }),
        drafts: {
          save: (draft: Mail.Draft) => act<Mail.Detail>("draft", draft),
          discard: (draftId: string, revision: string) =>
            act<{ ok: true }>("discard", { draftId, revision }),
        },
        send: (draftId: string, revision: string, key: string) =>
          act<Mail.Submission>("send", { draftId, revision, key }),
        status: (key: string) => act<Mail.Submission>("status", { key }),
      };
    },
  };
}

export type Options = { baseUrl?: string; fetch?: typeof fetch };
/** What `fetch` is given for one call. The header tells the server that this is no form of another site. */
export const requestOf = (
  path: string,
  body: unknown,
  { baseUrl = "" }: Options,
): [string, RequestInit] => [
  baseUrl + "/api/" + path,
  {
    credentials: "same-origin",
    headers: { "X-Mail-Client": "1", "Content-Type": "application/json" },
    method: body === undefined ? "GET" : "POST",
    body: JSON.stringify(body),
  },
];
