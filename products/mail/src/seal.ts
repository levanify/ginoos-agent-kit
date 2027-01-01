// Encrypts what is kept with the key of this server. Records of every earlier version open with it.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { Redacted, Result, Schema } from "effect";

/** The 32 bytes of MAIL_KEY. */
export type Key = Redacted.Redacted<Buffer>;
/** Another key wrote it, or its shape is one that we never wrote. It says nothing of what stood there. */
export class Unreadable extends Schema.TaggedError<Unreadable, { readonly brand: unique symbol }>()(
  "Unreadable",
  { message: Schema.String },
) {}
export type Seal = ReturnType<typeof sealWith>;

const parse = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

export const sealWith = (key: Key) => {
  const encrypt = (text: string) => {
    const nonce = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", Redacted.value(key), nonce);
    const data = Buffer.concat([c.update(text, "utf8"), c.final()]);
    return Buffer.concat([nonce, c.getAuthTag(), data]).toString("base64");
  };
  const decrypt = (sealed: string) => {
    const b = Buffer.from(sealed, "base64");
    const d = createDecipheriv("aes-256-gcm", Redacted.value(key), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString();
  };
  return {
    /** What a value of this schema is when it is stored. */
    encode: <T, E>(schema: Schema.Codec<T, E>) => {
      const encode = Schema.encodeResult(Schema.fromJsonString(schema));
      return (value: T) =>
        encode(value).pipe(
          Result.map(encrypt),
          Result.mapError(() => new Unreadable({ message: "This cannot be stored in its shape." })),
        );
    },
    decode: <T, E>(schema: Schema.Codec<T, E>) => {
      const right = Schema.is(schema),
        decode = Schema.decodeUnknownResult(schema);
      return (sealed: string) =>
        Result.try({
          try: () => decrypt(sealed),
          catch: () => new Unreadable({ message: "This was written with another MAIL_KEY." }),
        }).pipe(
          Result.flatMap((text) =>
            parse(text).pipe(
              // A search reads every message. To look at the shape is fast, and only an odd one has to be repaired.
              Result.flatMap((value) => (right(value) ? Result.succeed(value) : decode(value))),
              Result.mapError(
                () => new Unreadable({ message: "What is stored has an unknown shape." }),
              ),
            ),
          ),
        );
    },
    /** Stands for this text in the database, where the text itself may not be. */
    fingerprint: (text: string) =>
      createHmac("sha256", Redacted.value(key)).update(text).digest("base64"),
  };
};
