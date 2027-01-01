// A mail as the text that travels: written for a draft of Gmail, and read from what Gmail has.
import { Effect } from "effect";
import { type AddressObject, simpleParser } from "mailparser";
import MailComposer from "nodemailer/lib/mail-composer";
import { nameOf, safe, typeOf } from "./content.ts";
import { kindOf, MimeFailed, mimeTooLarge } from "./failures.ts";
import type { Draft } from "./inputs.ts";
import type { Detail } from "./stored.ts";
import type { Address } from "./types.ts";

type Before = {
  readonly internetId?: string | undefined;
  readonly references?: string[] | undefined;
};
/** `parent` is what it answers, and `prior` the draft as it was. */
export const mime = Effect.fn("Mime.write")(function* (d: Draft, parent?: Before, prior?: Before) {
  const replying = d.kind === "reply" || d.kind === "replyAll";
  const target = replying ? parent?.internetId : undefined;
  const kept = (prior ?? d.copyOf)?.references;
  const references = target ? [...(parent?.references ?? []), target] : kept;
  const compiled = new MailComposer({
    from: d.from,
    to: d.to,
    cc: d.cc,
    bcc: d.bcc,
    subject: d.subject,
    text: d.text,
    html: d.html ? safe(d.html) : undefined,
    inReplyTo: target ?? kept?.at(-1),
    references,
    attachments: d.files.map((f) => ({
      filename: f.name,
      contentType: f.type,
      content: Buffer.from(f.data, "base64"),
      cid: f.cid || undefined,
    })),
    disableFileAccess: true,
    disableUrlAccess: true,
  }).compile();
  compiled.keepBcc = true;
  const raw = yield* Effect.tryPromise({
    try: () => compiled.build(),
    catch: (cause) => new MimeFailed({ doing: "write", reason: kindOf(cause) }),
  });
  if (raw.length > 36700160) return yield* mimeTooLarge();
  return raw.toString("base64url");
});
const addresses = (value: AddressObject | AddressObject[] | undefined): Address[] =>
  [value ?? []]
    .flat()
    .flatMap((a) => a.value.map((x) => ({ name: x.name, email: x.address ?? "" })));
/** Everything of it but what only the provider knows. */
export const readMime = Effect.fn("Mime.read")(function* (raw: string) {
  const options = { skipImageLinks: true, skipHtmlToText: false };
  const m = yield* Effect.tryPromise({
    try: () => simpleParser(Buffer.from(raw, "base64url"), options),
    catch: (cause) => new MimeFailed({ doing: "read", reason: kindOf(cause) }),
  });
  return {
    from: addresses(m.from)[0] ?? { email: "" },
    to: addresses(m.to),
    cc: addresses(m.cc),
    bcc: addresses(m.bcc),
    replyTo: addresses(m.replyTo),
    subject: m.subject ?? "",
    text: m.text ?? "",
    html: safe(m.html || ""),
    files: m.attachments.map((f) => ({
      name: nameOf(f.filename),
      type: typeOf(f.contentType),
      data: f.content.toString("base64"),
      size: f.content.length,
      cid: f.cid || undefined,
    })),
    internetId: m.messageId,
    references: m.references ? [m.references].flat() : m.inReplyTo ? [m.inReplyTo] : [],
  } satisfies Partial<Detail>;
});
