/** Takes keys out of what is saved. What still looks like one is not saved at all. */

export const REMOVED = "REMOVED";
/** Names of fields that have a key, and of those that only say where the next page begins. */
const FIELD =
  /(^|_)(token|secret|password|passwd|api_?key|private_key|access_key|signature|sig|credentials?|authorization|cookie|session_id|assertion|code_verifier)$/;
const PLACE = /(^|_)(page|cursor|sync|next|continuation)_token$/;
const HEADER = /auth|key|token|secret|cookie|signature|credential|session/i;
/** Keys that say themselves what they are. */
const SHAPES = [
  /\b(sk|pk|rk|ak)[-_](live|test|ant|proj|or)[-_][\w-]{8,}/,
  /\bsk-[\w-]{16,}/,
  /\bgh[oprsu]_\w{20,}|\bgithub_pat_\w{20,}|\bglpat-[\w-]{16,}/,
  /\bxox[abeoprs]-[\w-]{10,}/,
  /\b(AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[\w-]{30,}|\bya29\.[\w-]{10,}/,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(Bearer|Basic) (?=[\w+/=.~-]*\d)[\w+/=.~-]{12,}/,
];
const SHORTEST = 6;

/** A key as it can stand in an address, in JSON, or together with others in base64. */
const formsOf = (key: string) => [
  key,
  encodeURIComponent(key),
  JSON.stringify(key).slice(1, -1),
  Buffer.from(key).toString("base64"),
  Buffer.from(key).toString("base64url"),
];
/** The keys that a request had in its headers, whatever the test says about them. */
function keysIn(headers: Headers): string[] {
  return [...headers].flatMap(([name, value]) => {
    if (!HEADER.test(name)) return [];
    const parts = value.split(/[\s,;]+/).flatMap((part) => [part, part.replace(/^[\w-]+=/, "")]);
    const basic = /^Basic (.+)$/i.exec(value)?.[1];
    const pair = basic ? Buffer.from(basic, "base64").toString("utf8").split(":") : [];
    return [value, ...parts, ...pair].filter((part) => part.length >= SHORTEST * 2);
  });
}

const isField = (name: string) => {
  const plain = name
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .replace(/[^a-z\d]+/gi, "_")
    .toLowerCase();
  return FIELD.test(plain) && !PLACE.test(plain);
};
/** In JSON and in a form, and in an address. */
function inText(text: string): string {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === "object" && value !== null) {
      const clean = JSON.stringify(inFields(value));
      return clean === JSON.stringify(value) ? text : clean;
    }
  } catch {
    // It is not JSON.
  }
  return text.replace(/([?&]|^)([\w.[\]-]+)=([^&#\s"<>]*)/g, (all, before, name) =>
    isField(String(name)) ? `${before}${name}=${REMOVED}` : String(all),
  );
}
function inFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inFields);
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([name, each]) => [
        name,
        isField(name) && typeof each === "string" ? REMOVED : inFields(each),
      ]),
    );
  return typeof value === "string" ? inText(value) : value;
}

/** The same value, and every key in it is `REMOVED`. It throws if something is left that looks like a key. */
export function withoutKeys<A>(
  value: A,
  secrets: readonly string[],
  requests: readonly Headers[],
): A {
  const short = secrets.find((secret) => secret.length < SHORTEST);
  if (short !== undefined)
    throw new Error(`A key of ${short.length} characters cannot be told from other text.`);
  const keys = new Set([...secrets, ...requests.flatMap(keysIn)].flatMap(formsOf));
  // The longest first, because a shorter one can be a part of it.
  const all = [...keys].sort((one, two) => two.length - one.length);
  const clean = (each: unknown): unknown => {
    if (typeof each === "string")
      return inText(all.reduce((text, key) => text.replaceAll(key, REMOVED), each));
    if (Array.isArray(each)) return each.map(clean);
    if (typeof each === "object" && each !== null)
      return Object.fromEntries(Object.entries(each).map(([name, one]) => [name, clean(one)]));
    return each;
  };
  const result = clean(value);
  const text = JSON.stringify(result);
  const shape = SHAPES.find((each) => each.test(text));
  if (shape)
    throw new Error(
      `Something here still looks like a key (${shape}), so nothing was saved. Name it in \`secrets\`.`,
    );
  return result as A;
}
