/**
 * Requests to addresses that users give, from a server that may sit next to private systems. The address that is
 * checked is the one that is then connected to, so a name that changes its answer in between gains nothing.
 */
import dns from "node:dns";
import type { IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { Data, Effect, Result } from "effect";

/** Nothing was sent, because of the address. The message is for the one who gave it. */
export class AddressRefused extends Data.TaggedError("AddressRefused")<{
  readonly message: string;
}> {}
/** The name, the connection or the answer failed, or the one who asked no longer waits. */
export class NoAnswer extends Data.TaggedError("NoAnswer")<{ readonly cause: unknown }> {}

/** IPv4 ranges that are not public, from the IANA special-purpose registry. */
const PRIVATE_IPV4: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
  // Looks public, but inside Azure it is the platform's own service, reachable from every machine.
  ["168.63.129.16", 32],
];
/** Networks that only have IPv6 reach public IPv4 hosts through this prefix. */
const NAT64 = "64:ff9b::";

const refused = new BlockList();
for (const [network, bits] of PRIVATE_IPV4) {
  refused.addSubnet(network, bits, "ipv4");
  refused.addSubnet(`${NAT64}${network}`, 96 + bits, "ipv6");
}
refused.addSubnet("2001::", 23, "ipv6"); // Teredo and other protocol assignments
refused.addSubnet("2001:db8::", 32, "ipv6"); // documentation
refused.addSubnet("2002::", 16, "ipv6"); // 6to4, which can wrap any IPv4 address
refused.addSubnet("3fff::", 20, "ipv6"); // documentation

/** Everything outside these is loopback, private, link-local, multicast, IPv4-mapped or unassigned. */
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
globalIpv6.addSubnet(NAT64, 96, "ipv6");

/** Whether this is an IP address on the internet. A name is not one. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !refused.check(address, "ipv4");
  return version === 6 && globalIpv6.check(address, "ipv6") && !refused.check(address, "ipv6");
}

const isPrivate = (host: string) =>
  new AddressRefused({ message: `${host} leads to a private or reserved network address.` });

/**
 * For `http.request` and `https.request`: a name of which one address is private fails with `AddressRefused`, and
 * nothing is connected. Node does not ask it about a host that is an IP address. Check that with `isPublicAddress`.
 */
export const publicLookup: LookupFunction = (host, options, callback) => {
  dns.lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    const [first] = addresses;
    if (!first || !addresses.every(({ address }) => isPublicAddress(address)))
      return callback(isPrivate(host), "", 0);
    if (options.all) callback(null, addresses);
    else callback(null, first.address, first.family);
  });
};

/**
 * Sends a GET to an https address on the internet. Redirects come back as they are, and the next address needs the
 * same check. `request.signal` ends all of it, also while the body is read, so give one with a time limit.
 * `allowed` names hosts of tests, which may be private.
 */
export const sendPublic = Effect.fn("sendPublic")(function* (
  request: Request,
  { allowed = [] }: { readonly allowed?: readonly string[] | undefined } = {},
) {
  const url = new URL(request.url);
  if (url.protocol !== "https:" || request.method !== "GET")
    return yield* new AddressRefused({
      message: "Only GET requests to https:// addresses are allowed.",
    });
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const isAllowed = allowed.includes(host);
  if (!isAllowed && isIP(host) && !isPublicAddress(host)) return yield* isPrivate(host);
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.set("accept-encoding", "gzip, br");
  return yield* Effect.callback<Response, AddressRefused | NoAnswer>((resume, interrupted) => {
    const fail = (cause: unknown) =>
      resume(Effect.fail(cause instanceof AddressRefused ? cause : new NoAnswer({ cause })));
    httpsRequest(
      {
        host,
        port: url.port || 443,
        path: url.pathname + url.search,
        headers: Object.fromEntries(headers),
        servername: isIP(host) ? "" : host,
        lookup: isAllowed ? dns.lookup : publicLookup,
        // Never a pooled connection, which might have been opened without the check above.
        agent: false,
        // The one of the request lasts until its sender has read the body.
        signal: AbortSignal.any([interrupted, request.signal]),
      },
      (message) => {
        const response = Result.try({ try: () => toResponse(message), catch: (error) => error });
        if (Result.isSuccess(response)) return resume(Effect.succeed(response.success));
        message.destroy();
        fail(response.failure);
      },
    )
      .on("error", fail)
      .end();
  });
});

function toResponse(message: IncomingMessage): Response {
  const headers = new Headers();
  for (const [name, values] of Object.entries(message.headersDistinct))
    for (const value of values ?? []) headers.append(name, value);
  const status = message.statusCode ?? 0;
  if ([204, 205, 304].includes(status)) {
    message.resume();
    return new Response(null, { status, headers });
  }
  const body: unknown = Readable.toWeb(decoded(message, headers));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it is one, with the types of Node and not of the web
  return new Response(body as ReadableStream, { status, headers });
}

/** Undo the content encoding, as `fetch` does. */
function decoded(message: IncomingMessage, headers: Headers): Readable {
  const encoding = headers.get("content-encoding")?.toLowerCase();
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? createGunzip()
      : encoding === "br"
        ? createBrotliDecompress()
        : encoding === "deflate"
          ? createInflate()
          : null;
  if (!decoder) return message;
  headers.delete("content-encoding");
  headers.delete("content-length");
  // `pipe` alone would leave either side open when the other one fails or is cancelled.
  message.on("error", (error) => decoder.destroy(error));
  decoder.on("close", () => message.destroy());
  return message.pipe(decoder);
}
