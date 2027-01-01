/** The calls of the server with nothing but `fetch`, because pages load this. `calls.ts` has them for Effect. */
import type {
  Answer,
  ApiError,
  ApiKey,
  ClientConversation,
  HarnessEvent,
  Me,
  Message,
  NewConnection,
  NewConversation,
  Offer,
  PageEnd,
  Product,
  SavedConnection,
  SavedKey,
  Sent,
  Settings,
} from "@levanify/harness-core/pages";

export type ClientOptions = {
  baseUrl: string;
  /**
   * What your backend signed for this user, or a function that gets a fresh one. Leave it out in a page
   * at the server's own address: there the browser is signed in.
   */
  token?: string | (() => Promise<string>);
  fetch?: typeof fetch;
  /** Ends every request and every stream of this client. */
  signal?: AbortSignal;
};

export class HarnessClientError extends Error {
  readonly code: ApiError["error"]["code"];
  readonly status: number;
  constructor(code: ApiError["error"]["code"], message: string, status: number) {
    super(message);
    this.name = "HarnessClientError";
    this.code = code;
    this.status = status;
  }
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;
/** A newer server may have codes that this version does not know. */
const isCode = (value: unknown): value is ApiError["error"]["code"] => typeof value === "string";
/** What our server says when it refuses. Something in between may have answered in its place, with anything. */
async function refusalIn(response: Response): Promise<HarnessClientError> {
  const answer: unknown = await response.json().catch(() => undefined);
  const { code, message } = isObject(answer) && isObject(answer.error) ? answer.error : {};
  return new HarnessClientError(
    isCode(code) ? code : "internal",
    typeof message === "string" ? message : `The server answered ${response.status}.`,
    response.status,
  );
}

/** Aborted as soon as one of them is. */
export const either = (one: AbortSignal | undefined, other: AbortSignal | undefined) =>
  one && other ? AbortSignal.any([one, other]) : (one ?? other);

/** The server says something every 15 seconds. Without that, the connection is dead. */
const SILENT_MS = 45_000;
/** For a whole answer. Longer than the server waits for its database, so that its own answer comes first. */
const ANSWER_MS = 120_000;
/** The same with pictures, which take a while over a slow line. A server waits no longer for a request either. */
const PICTURES_MS = 300_000;

export function createHarnessClient(options: ClientOptions) {
  const base = options.baseUrl.replace(/\/$/, "");
  const send = options.fetch ?? fetch;

  const call = async (signal: AbortSignal, method: string, path: string, body?: unknown) => {
    const given = options.token;
    const token = typeof given === "function" ? await unlessAborted(signal, given()) : given;
    const response = await send(`${base}/v1${path}`, {
      signal,
      method,
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (response.ok) return response;
    throw await refusalIn(response);
  };
  const json = <T>(method: string, path: string, body?: unknown, ms = ANSWER_MS): Promise<T> =>
    within(ms, options.signal, async (signal): Promise<T> => {
      const response = await call(signal, method, path, body);
      // oxlint-disable-next-line typescript/no-unsafe-return -- Our own server, and api.ts says for both what it answers.
      return response.json();
    });
  const done = (method: string, path: string, body?: unknown): Promise<void> =>
    within(ANSWER_MS, options.signal, async (signal) => {
      await call(signal, method, path, body);
    });
  const one = (id: string) => `/conversations/${encodeURIComponent(id)}`;

  return {
    me: () => json<Me>("GET", "/me"),
    models: () => json<Offer>("GET", "/models"),

    keys: async () => (await json<{ keys: SavedKey[] }>("GET", "/keys")).keys,
    putKey: (key: ApiKey) => done("PUT", "/keys", key),
    removeKey: (type: ApiKey["type"]) => done("DELETE", `/keys/${type}`),

    connections: async () =>
      (await json<{ connections: SavedConnection[] }>("GET", "/connections")).connections,
    putConnection: (name: string, connection: NewConnection) =>
      done("PUT", `/connections/${encodeURIComponent(name)}`, connection),
    removeConnection: (name: string) => done("DELETE", `/connections/${encodeURIComponent(name)}`),

    /** Products of the same people, for conversations to work in. `page` leads back to `returnTo`. */
    products: async (returnTo: string) => {
      const query = new URLSearchParams({ return: returnTo });
      return (await json<{ products: Product[] }>("GET", `/products?${query}`)).products;
    },

    /** The ones used last come first, 200 at a time. For more, pass the last one you have. */
    conversations: async (after?: PageEnd) => {
      const query = after && new URLSearchParams({ updatedAt: after.updatedAt, id: after.id });
      const path = query ? `/conversations?${query}` : "/conversations";
      return (await json<{ conversations: ClientConversation[] }>("GET", path)).conversations;
    },
    createConversation: (settings: NewConversation = {}) =>
      json<ClientConversation>("POST", "/conversations", settings),
    conversation: (id: string) => json<ClientConversation>("GET", one(id)),
    updateConversation: (id: string, settings: Settings) =>
      json<ClientConversation>("PATCH", one(id), settings),
    deleteConversation: (id: string) => done("DELETE", one(id)),

    /** Starts a turn. The model decides which harness runs it. */
    send: (id: string, message: Message) =>
      json<Sent>(
        ...(["POST", `${one(id)}/messages`, message] as const),
        message.images?.length ? PICTURES_MS : ANSWER_MS,
      ),
    answer: (id: string, requestId: string, answer: Answer) =>
      done("POST", `${one(id)}/requests/${encodeURIComponent(requestId)}`, answer),
    /** An image of a message, by the id in the message. */
    image: (id: string, imageId: string): Promise<Blob> =>
      within(ANSWER_MS, options.signal, async (signal) => {
        const path = `${one(id)}/images/${encodeURIComponent(imageId)}`;
        return (await call(signal, "GET", path)).blob();
      }),
    interrupt: (id: string) => done("POST", `${one(id)}/interrupt`),

    /**
     * Everything after `after`, then live. Reconnects by itself, without gaps or repeats. Ends with its
     * `signal`, or with the one of the client.
     */
    async *events(
      id: string,
      { after = 0, signal: own }: { after?: number; signal?: AbortSignal } = {},
    ): AsyncGenerator<HarnessEvent> {
      const signal = either(options.signal, own);
      let seen = after;
      let failures = 0;
      let refused = false;
      while (!signal?.aborted) {
        try {
          const path = `${one(id)}/events?after=${seen}`;
          const response = await within(SILENT_MS, signal, (limited) => call(limited, "GET", path));
          for await (const event of readEvents(response)) {
            failures = 0;
            refused = false;
            if ("seq" in event) seen = event.seq;
            if (signal?.aborted) return;
            yield event;
            if (signal?.aborted) return;
          }
        } catch (error) {
          if (signal?.aborted) return;
          const status = error instanceof HarnessClientError ? error.status : 500;
          // A token that ran out while the stream was open is replaced once.
          const expired: boolean =
            status === 401 && typeof options.token === "function" && !refused;
          if (status < 500 && status !== 429 && !expired) throw error;
          refused ||= expired;
        }
        const wait = Math.min(10_000, 250 * 2 ** failures++);
        await pause(wait, signal);
      }
    },
  };
}

export type HarnessClient = ReturnType<typeof createHarnessClient>;

/** Gives up when `work` takes longer, and when `signal` is aborted. What it asked for may be done all the same. */
async function within<T>(
  ms: number,
  signal: AbortSignal | undefined,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  signal?.throwIfAborted();
  const late = new AbortController();
  const message = `The server did not answer within ${ms / 1_000} seconds. What you asked for may have been done.`;
  const timer = setTimeout(() => late.abort(new DOMException(message, "TimeoutError")), ms);
  const both = either(signal, late.signal) ?? late.signal;
  try {
    return await unlessAborted(both, work(both));
  } finally {
    clearTimeout(timer);
  }
}

/** Fails as soon as the signal is aborted, also when the work never ends. */
async function unlessAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  let stop = () => {};
  const aborted = new Promise<never>((_, refuse) => {
    stop = () => refuse(signal.reason);
    signal.addEventListener("abort", stop);
  });
  try {
    const done = await Promise.race([aborted, work]);
    signal.throwIfAborted();
    return done;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** Over at once when nobody waits for it any more. */
const pause = (ms: number, signal: AbortSignal | undefined) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });

async function* readEvents(response: Response): AsyncGenerator<HarnessEvent> {
  if (!response.body) return;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  try {
    while (true) {
      const silent = setTimeout(() => void reader.cancel().catch(() => {}), SILENT_MS);
      const { done, value } = await reader.read().finally(() => clearTimeout(silent));
      if (done) return;
      const lines = (rest + value).split("\n");
      rest = lines.pop() ?? "";
      // Our server writes each event as one `data:` line.
      for (const line of lines) if (line.startsWith("data: ")) yield JSON.parse(line.slice(6));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
