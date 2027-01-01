/**
 * Answers of a real service, kept in a file. A test replays them, and `TEST_RECORD=1` asks the real one again. Keys
 * never come into the file.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Ending } from "./ending.ts";
import { allowHost } from "./internet.ts";
import { withoutKeys } from "./keys.ts";
import { listening } from "./servers.ts";

export interface Recording {
  /** The real service, such as `https://api.example.com`. */
  readonly of: string;
  /** Where its answers are: `new URL("recorded/mail.json", import.meta.url)`. */
  readonly file: URL;
  /** Every key that the test uses, such as `process.env.TEST_MAIL_KEY`. In a replay each may be missing. */
  readonly secrets?: readonly (string | undefined)[];
}
interface Body {
  readonly text?: string;
  /** What is not text, as base64. */
  readonly bytes?: string;
}
interface Kept {
  readonly request: Body & { readonly method: string; readonly path: string };
  readonly response: Body & {
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
  };
}
interface Saved {
  readonly of: string;
  /** The day, so that somebody sees when it is time to record again. */
  readonly on: string;
  readonly answers: readonly Kept[];
}

/** What a program may act on. Others can have a key, or say whose account it is. */
const HEADERS = /^(content-type|etag|last-modified|link|location|retry-after|x-?ratelimit-.+)$/i;
/** They belong to one connection, and the next one makes its own. */
const OWN = /^(host|connection|content-length|transfer-encoding|accept-encoding|keep-alive)$/i;

function bodyOf(bytes: Uint8Array): Body {
  if (bytes.length === 0) return {};
  try {
    return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return { bytes: Buffer.from(bytes).toString("base64") };
  }
}
/** The same text with another address in it, also where an address is a part of another one. */
const moved = (text: string, from: string, to: string) =>
  text.replaceAll(from, to).replaceAll(encodeURIComponent(from), encodeURIComponent(to));
/** What was asked, as the real service gets it: with its own address, and not that of the local server. */
async function askedOf(request: Request, origin: string, real: string): Promise<Kept["request"]> {
  const { pathname, search } = new URL(request.url);
  const { text, bytes } = bodyOf(await bytesOf(request));
  return {
    ...{ method: request.method, path: moved(pathname + search, origin, real) },
    ...(text !== undefined && { text: moved(text, origin, real) }),
    ...(bytes !== undefined && { bytes }),
  };
}
const nameOf = ({ method, path }: Kept["request"]) => `${method} ${path}`;
const bytesOf = async (from: Request | Response) => new Uint8Array(await from.arrayBuffer());

/**
 * Runs `work` with the address of a server that answers as the real service did. What was not recorded fails the test,
 * and so does an answer that nobody asks for any more.
 *
 * With `TEST_RECORD=1` the server asks the real service, and the file is written when `work` has passed. So put what the
 * test expects into `work`.
 */
export const recorded = <A>(
  t: Ending,
  recording: Recording,
  work: (origin: string) => Promise<A>,
): Promise<A> =>
  process.env.TEST_RECORD === "1" ? record(t, recording, work) : replay(t, recording, work);

async function record<A>(
  t: Ending,
  { of, file, secrets = [] }: Recording,
  work: (origin: string) => Promise<A>,
) {
  const real = new URL(of);
  const known = secrets.map((secret) => {
    assert(secret, "To record, set every key that `secrets` names. Its name begins with TEST_.");
    return secret;
  });
  const isOver = allowHost(real.hostname);
  const answers: Kept[] = [];
  const used: Headers[] = [];
  let problem: unknown;
  const origin = await listening(t, async (request) => {
    const asked = await askedOf(request, origin, real.origin);
    const sent = asked.text ?? (asked.bytes && Buffer.from(asked.bytes, "base64"));
    const headers = new Headers([...request.headers].filter(([name]) => !OWN.test(name)));
    used.push(headers);
    try {
      const answer = await fetch(real.origin + asked.path, {
        ...{ method: request.method, headers, redirect: "manual" },
        ...(sent && { body: sent }),
      });
      const got = bodyOf(await bytesOf(answer));
      const hidden = Buffer.from(got.bytes ?? "", "base64");
      assert(!known.some((key) => hidden.includes(key)), "An answer that is not text has a key.");
      const { status } = answer;
      const kept = Object.fromEntries([...answer.headers].filter(([name]) => HEADERS.test(name)));
      const response = { status, headers: kept, ...got };
      answers.push({ request: asked, response });
      return responseOf(response, real.origin, origin);
    } catch (error) {
      problem = error;
      return new Response(null, { status: 502 });
    }
  });
  try {
    const result = await work(origin);
    if (problem !== undefined)
      throw new Error(`There is an answer of ${of} that cannot be kept.`, { cause: problem });
    const all = { of, on: new Date().toISOString().slice(0, 10), answers } satisfies Saved;
    const clean = withoutKeys(all, known, used);
    const path = fileURLToPath(file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(clean, null, 2)}\n`);
    return result;
  } finally {
    isOver();
  }
}

/** With the address of the local server in place of the real one, so that the next page is asked for here too. */
function responseOf({ status, headers, text, bytes }: Kept["response"], from: string, to: string) {
  const here = (value: string) => moved(value, from, to);
  const own = Object.entries(headers).map(([name, value]): [string, string] => [name, here(value)]);
  const body = text === undefined ? bytes && Buffer.from(bytes, "base64") : here(text);
  return new Response(body || null, { status, headers: own });
}

async function replay<A>(
  t: Ending,
  { of, file, secrets = [] }: Recording,
  work: (origin: string) => Promise<A>,
) {
  const again = "Record it with TEST_RECORD=1 and the real keys.";
  const path = fileURLToPath(file);
  let kept: Saved;
  try {
    kept = JSON.parse(readFileSync(path, "utf8")) as Saved;
  } catch (error) {
    throw new Error(`There is no recording at ${path}. ${again}`, { cause: error });
  }
  const real = new URL(of).origin;
  const left = [...kept.answers];
  const wrong: string[] = [];
  const known = secrets.flatMap((secret) => (secret ? [secret] : []));
  const origin = await listening(t, async (request) => {
    const asked = withoutKeys(await askedOf(request, origin, real), known, [request.headers]);
    const same = left.findIndex((each) => isSame(each.request, asked));
    if (same < 0) {
      const isOther = left.some((each) => nameOf(each.request) === nameOf(asked));
      wrong.push(`${nameOf(asked)}${isOther ? ", with another body" : ""}`);
      return Response.json({ error: "This was not recorded." }, { status: 501 });
    }
    const [{ response }] = left.splice(same, 1) as [Kept];
    return responseOf(response, real, origin);
  });
  const missing = () => `${path} has no answer to ${wrong.join(" and ")}. ${again}`;
  let result: A;
  try {
    result = await work(origin);
  } catch (error) {
    // What was missing explains the rest.
    throw wrong.length ? new Error(missing(), { cause: error }) : error;
  }
  if (wrong.length) throw new Error(missing());
  const unused = left.map(({ request }) => nameOf(request)).join(" and ");
  if (unused) throw new Error(`Nobody asks for ${unused} of ${path} any more. ${again}`);
  return result;
}
const isSame = (one: Kept["request"], two: Kept["request"]) =>
  nameOf(one) === nameOf(two) && one.text === two.text && one.bytes === two.bytes;
