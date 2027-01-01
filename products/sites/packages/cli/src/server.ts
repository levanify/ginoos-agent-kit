/** One Agent Sites server, through what it offers everyone: MCP tools, transfer links, import. */

import { Effect } from "effect";
import packageJson from "../package.json" with { type: "json" };
import { codeOf, type FailureCode, failed, failure, reasonOf } from "./errors.ts";
import { isObject, parseObject } from "./json.ts";

const PROTOCOL = "2026-07-28";
const TOOL_MS = 120_000;
const TRANSFER_MS = 15 * 60_000;

/** What `list_sites`, `get_site` and `create_site` return about a site. */
export interface SiteInfo {
  id: string;
  slug: string;
  name: string;
  role: string;
  visibility: string;
  url: string;
  draft_url: string;
  draft_version: number;
  live_version: number | null;
}

export interface Published {
  version: number;
  url: string;
  who_can_open: string;
  hosts_awaiting_approval: string[];
  secrets_missing: string[];
  console_url: string;
}

export interface Imported {
  id: string;
  slug: string;
  name: string;
  url: string;
  draftUrl: string;
  draftVersion: number;
}

/** What a server of ours answers has the form that its contract promises. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an older or newer server may say more or less than a schema here would ask for
const promised = <T>(answer: unknown) => answer as T;

export type Server = ReturnType<typeof serverAt>;

export function serverAt({ origin, key }: { origin: string; key: string }) {
  const authorization = `Bearer ${key}`;

  const send = Effect.fn("send")(function* (url: string, timeout: number, init: RequestInit) {
    const to = new URL(url).origin;
    const response = yield* Effect.tryPromise({
      try: () => fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(timeout) }),
      catch: (error) => {
        const { name, cause } = error instanceof Error ? error : { name: "unknown", cause: null };
        const reason = codeOf(cause) ?? name;
        return failed(
          `Could not reach ${to} (${reason}). Check the address and that the server is running.`,
        );
      },
    });
    if (response.status >= 300 && response.status < 400)
      return yield* failed(
        `${to} sends visitors on to ${response.headers.get("location")}. Sign in to that address instead.`,
      );
    if (response.status === 401)
      return yield* failure(
        "signed_out",
        `${origin} did not accept the API key. Make a new one at ${origin}/connect, then run: agent-sites login ${origin}`,
      );
    if (response.ok) return response;
    const text = yield* textOf(response);
    const { code, message, currentVersion } = objectIn(parseObject(text)?.error);
    return yield* failure(
      failureCode(code),
      typeof message === "string" ? message : `${to} answered ${response.status}.`,
      currentVersion ? { currentVersion } : {},
    );
  });

  /** One stateless MCP request. */
  const tool = <T>(name: string, args: Record<string, unknown> = {}) =>
    Effect.gen(function* () {
      const response = yield* send(`${origin}/mcp`, TOOL_MS, {
        method: "POST",
        headers: {
          authorization,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": PROTOCOL,
          "mcp-method": "tools/call",
          "mcp-name": name,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args, _meta: ABOUT },
        }),
      });
      const text = yield* textOf(response);
      const streamed = response.headers.get("content-type")?.startsWith("text/event-stream");
      // One request has one answer, so a stream holds a single message with data.
      const { result, error } = objectIn(
        parseObject(streamed ? (text.match(/^data: ?(\{.*)$/m)?.[1] ?? "") : text),
      );
      if (!isObject(result)) {
        const { message } = objectIn(error);
        return yield* failed(
          typeof message === "string"
            ? message
            : `${origin}/mcp answered ${response.status}, but not as an Agent Sites server does.`,
        );
      }
      if (result.isError) {
        const content: unknown[] = Array.isArray(result.content) ? result.content : [];
        const { text: said } = objectIn(content[0]);
        return yield* toolError(typeof said === "string" ? said : "");
      }
      return promised<T>(result.structuredContent);
    });

  return {
    origin,
    consoleUrl: (siteId: string) => `${origin}/sites/${siteId}`,
    tool,

    /** The link carries its own permission, so the key stays out of it. */
    upload: Effect.fn("upload")(function* (url: string, archive: Uint8Array<ArrayBuffer>) {
      const response = yield* send(url, TRANSFER_MS, {
        method: "PUT",
        headers: { "content-type": "application/gzip" },
        body: archive,
      });
      const saved = yield* jsonOf(response);
      return promised<{ version: number }>(saved);
    }),

    download: Effect.fn("download")(function* (site: string, includeData: boolean) {
      const asked = { site, include_data: includeData };
      const { url } = yield* tool<{ url: string }>("get_download_link", asked);
      const response = yield* send(url, TRANSFER_MS, {});
      const bytes = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: () => failed("The download broke off. Try again."),
      });
      return new Uint8Array(bytes);
    }),

    /** A new site from an archive, data included. */
    importArchive: Effect.fn("importArchive")(function* (
      archive: Uint8Array<ArrayBuffer>,
      name?: string,
    ) {
      const query = name ? `?name=${encodeURIComponent(name)}` : "";
      const response = yield* send(`${origin}/transfer/import${query}`, TRANSFER_MS, {
        method: "POST",
        headers: { authorization, "content-type": "application/gzip" },
        body: archive,
      });
      const site = yield* jsonOf(response);
      return promised<Imported>(site);
    }),
  };
}

const ABOUT = {
  "io.modelcontextprotocol/protocolVersion": PROTOCOL,
  "io.modelcontextprotocol/clientInfo": { name: "agent-sites-cli", version: packageJson.version },
  "io.modelcontextprotocol/clientCapabilities": {},
};

const objectIn = (value: unknown) => (isObject(value) ? value : {});
const inItsWords = (error: unknown) => failed(reasonOf(error));
const textOf = (response: Response) =>
  Effect.tryPromise({ try: () => response.text(), catch: inItsWords });
const jsonOf = (response: Response) =>
  Effect.tryPromise({ try: (): Promise<unknown> => response.json(), catch: inItsWords });

const failureCode = (code: unknown): FailureCode => (code === "conflict" ? "conflict" : "failed");

/** Tools answer failures as text for a model: "Error (code): message", a next step, details. */
function toolError(text: string) {
  const [, code, message = text] =
    /^Error \((\w+)\): ([\s\S]*?)(?:\nNext step: |$)/.exec(text) ?? [];
  const details = parseObject(/\nDetails: (\{.*\})$/.exec(text)?.[1] ?? "") ?? {};
  return failure(failureCode(code), message, details);
}
