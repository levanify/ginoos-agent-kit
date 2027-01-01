/** The words that Postgres and its clients send each other, as far as the pooler and the tap read them. */

/** The whole messages in some bytes, and what is left of the next one. Each starts with a letter and its length. */
export function messagesIn(bytes: Buffer): { whole: Buffer[]; rest: Buffer } {
  const whole: Buffer[] = [];
  let at = 0;
  while (bytes.length - at >= 5) {
    const end = at + 1 + bytes.readUInt32BE(at + 1);
    if (end > bytes.length) break;
    whole.push(bytes.subarray(at, end));
    at = end;
  }
  return { whole, rest: bytes.subarray(at) };
}
export const kindOf = (message: Buffer) => message.toString("latin1", 0, 1);
/** The first message of a client has a length and no letter. */
export function firstIn(bytes: Buffer): Buffer | undefined {
  if (bytes.length < 8 || bytes.length < bytes.readUInt32BE(0)) return undefined;
  return bytes.subarray(0, bytes.readUInt32BE(0));
}
/** What a client asks for, in SQL. Undefined for every other message. */
export function statementIn(message: Buffer): { name: string; text: string } | undefined {
  const kind = kindOf(message);
  if (kind !== "Q" && kind !== "P") return undefined;
  const words = message.toString("utf8", 5).split("\0");
  const [name = "", text = ""] = kind === "Q" ? ["", words[0]] : words;
  return { name, text };
}
