/** What goes to other servers, and what their answers mean. */
import { createHmac } from "node:crypto";
import type { Json } from "@agent-tables/engine";
import { Option, Schema } from "effect";

export interface Request {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>> | Headers;
  readonly body?: string | undefined;
}
export interface Answer {
  readonly problem?: string;
  /** Whether it may work later. */
  readonly tryAgain?: boolean;
  readonly status?: number;
}
/** The hosts that may be sent to. Without this list, a base could reach the server's own network. */
export const notAllowed = (host: string): string =>
  `This server does not send to ${host}. Its owner can allow that with SEND_TO`;
/** What went wrong names the host only, for an address can be a secret. */
export function answerOf(host: string, status: number): Answer {
  if (status >= 200 && status < 300) return { status };
  if (status >= 300 && status < 400)
    return { status, problem: `${host} wants this sent somewhere else, which is not done` };
  return {
    status,
    problem: `${host} answered ${status}`,
    tryAgain: status >= 500 || [408, 425, 429].includes(status),
  };
}
export const noAnswer = (host: string): Answer => ({
  problem: `${host} did not answer`,
  tryAgain: true,
});
const readJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
/** Null also for what is no JSON. */
export const jsonIn = (text: string): Json => Option.getOrNull(readJson(text));

/** Once an email may have been taken, another one could be the second. */
export const unknownMail: Answer = {
  problem: "It is not known whether the mail server took this, so it is not sent again",
};
/** Errors before there is a connection or before anything of an email is sent, by their codes in nodemailer and Node. */
const beforeSending =
  /^(E(DNS|TLS|REQUIRETLS|PROXY|CONFIG|AUTH|NOAUTH|OAUTH2|ENVELOPE|MESSAGE|CONNREFUSED|NOTFOUND|AI_AGAIN|HOSTUNREACH|NETUNREACH)|(CONNECTION|GREETING|DNS)_TIMEOUT)$/;
const partOf = (error: unknown, name: string): unknown =>
  typeof error === "object" && error !== null ? Reflect.get(error, name) : undefined;
/**
 * What an error says of an email. A code of the mail server means that it did not take it, and from 500 on that it never
 * will. Without any code, whoever sends says so. What broke off or took too long says nothing.
 */
export function answerToMail(error: unknown): Answer {
  const response = partOf(error, "responseCode");
  if (typeof response === "number" && response >= 500)
    return { problem: `The mail server refused this, with the code ${response}` };
  const notTaken: Answer = { problem: "The mail server did not take this", tryAgain: true };
  if (typeof response === "number" && response >= 400) return notTaken;
  const cause = partOf(error, "cause"),
    codes = [
      partOf(error, "code"),
      partOf(error, "originalCode"),
      partOf(error, "timeoutType"),
      partOf(cause, "code"),
    ];
  if (codes.some((code) => typeof code === "string" && beforeSending.test(code))) return notTaken;
  const isUnclear =
    partOf(error, "maybeTaken") === true ||
    codes.some((code) => typeof code === "string") ||
    ["AbortError", "TimeoutError"].includes(String(partOf(error, "name")));
  return isUnclear ? unknownMail : notTaken;
}
/**
 * The headers and the signature follow https://www.standardwebhooks.com, for which there are libraries: the HMAC
 * with SHA-256 of `{webhook-id}.{webhook-timestamp}.{body}`, in base64 after "v1,". The key is what follows
 * "whsec_" in the secret, read as base64.
 */
export const signatureOf = (secret: string, id: string, time: string, body: string): string =>
  `v1,${createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64"))
    .update(`${id}.${time}.${body}`)
    .digest("base64")}`;
