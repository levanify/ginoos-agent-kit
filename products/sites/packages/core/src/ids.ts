import { Effect } from "effect";
import { certain, plainBytes } from "./library.ts";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** From `crypto` and not from Effect's `Random`, which others could predict. */
function random(length: number): string {
  let out = "";
  while (out.length < length)
    for (const byte of crypto.getRandomValues(new Uint8Array(length)))
      if (byte < 252 && out.length < length) out += ALPHABET[byte % 36];
  return out;
}

/** `site_k3v9…`: 20 characters of 36, about 103 bits. */
export const newId = (prefix: string) => `${prefix}_${random(20)}`;

/** As long as the others, and the same each time for the same parts. */
export const idFrom = (prefix: string, parts: readonly string[]) =>
  Effect.map(
    hashBytes(new TextEncoder().encode(JSON.stringify(parts))),
    (hash) => `${prefix}_${hash.slice(0, 32)}`,
  );

/** For links, codes and keys. About 206 bits. */
export const newToken = (prefix: string) => `${prefix}_${random(40)}`;

export const hashBytes = (bytes: Uint8Array): Effect.Effect<string> =>
  Effect.map(
    certain(() => crypto.subtle.digest("SHA-256", plainBytes(bytes))),
    (digest) => hex(new Uint8Array(digest)),
  );

/** Tokens are stored only as this. */
export const hashToken = (token: string) => hashBytes(new TextEncoder().encode(token));

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
