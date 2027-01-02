/** Asks a server as a client does, over MCP or HTTP, and reads the two kinds of answers as one. */
import type { Who } from "../program.ts";

export interface Answer {
  readonly ok: boolean;
  readonly status: number;
  /** Of a refusal, such as `not_found`. */
  readonly code: string;
  readonly data: unknown;
  /** All of it, as it was sent. */
  readonly text: string;
  /** It says that nobody knows whether the change was done. */
  readonly isUnsure: boolean;
  /** A mistake of the server, and no refusal. */
  readonly isBroken: boolean;
}
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const at = (value: unknown, ...path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>((now, key) => (isObject(now) ? now[key] : undefined), value);
const textOf = (value: unknown) => (typeof value === "string" ? value : "");
function jsonIn(text: string): unknown {
  // A stream of events has the same JSON after `data: `.
  const line = /^data: (.*)$/m.exec(text)?.[1] ?? text;
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/** One message of MCP. */
export const mcpRequest = (url: string, method: string, params: object): [string, RequestInit] => [
  url,
  {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  },
];
/** A call of `POST /notes/:note/edits` with an input that also has `note`. */
export function httpRequest(
  origin: string,
  route: string,
  input: Readonly<Record<string, unknown>>,
): [string, RequestInit] {
  const [method = "GET", path = "/"] = route.split(" ");
  const rest = { ...input };
  const url = new URL(
    origin +
      path.replace(/:(\w+)/g, (_, name: string) => {
        const value = rest[name];
        delete rest[name];
        return encodeURIComponent(String(value));
      }),
  );
  if (method !== "GET")
    return [
      url.href,
      { method, headers: { "content-type": "application/json" }, body: JSON.stringify(rest) },
    ];
  for (const [name, value] of Object.entries(rest))
    url.searchParams.set(name, typeof value === "string" ? value : JSON.stringify(value));
  return [url.href, { method }];
}

/** Sends it as somebody, and reads what comes back. It fails only if no answer comes. */
export async function asked(
  [url, init]: [string, RequestInit],
  as: Who,
  signal?: AbortSignal,
): Promise<Answer> {
  const response = await fetch(url, {
    ...{ ...init, redirect: "manual", signal: signal ?? null },
    headers: { ...Object.fromEntries(new Headers(init.headers)), ...as },
  });
  const text = await response.text();
  const { status } = response;
  const body = jsonIn(text);
  const result = at(body, "result");
  const words = textOf(at(result, "content", 0, "text"));
  const refusal = jsonIn(words);
  const isRefused = at(result, "isError") === true;
  const error = at(body, "error");
  const ok = response.ok && !isRefused && !(isObject(error) && "jsonrpc" in Object(body));
  const code = ok
    ? ""
    : (/^(?:Refused|Error) \((\w+)\)/.exec(words)?.[1] ??
      [
        at(result, "structuredContent", "refused"),
        ...[at(result, "structuredContent", "error", "refused"), at(error, "refused")],
        ...[at(body, "code"), at(error, "data", "code"), at(error, "code"), error],
        ...[at(result, "_meta", "error", "code"), at(refusal, "code"), at(refusal, "error")],
        at(refusal, "error", "code"),
      ]
        .map((each) => (typeof each === "number" ? String(each) : textOf(each)))
        .find(Boolean) ??
      String(status));
  return {
    ...{ ok, status, code, text },
    data: at(result, "structuredContent") ?? refusal ?? (words || (result ?? body)),
    isUnsure:
      at(result, "_meta", "kit", "unconfirmed") === true ||
      /may (have been|be) (saved|done)/i.test(text),
    isBroken: !ok && (status >= 500 || /^(broken|internal|server|server_error|-32603)$/.test(code)),
  };
}
