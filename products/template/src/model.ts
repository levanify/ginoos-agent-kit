/** What a note is, and its rules. Nothing here knows the database, the network or who asks. */
import { z } from "zod";

export const noteId = z.uuid();
export const revision = z.int().positive();
export const title = z.string().trim().min(1).max(200);
export const body = z.string().max(20_000);

/** What people and agents can change. */
export const content = z.object({ title, body });
export type Content = z.output<typeof content>;

export const note = content.extend({ id: noteId, revision, updated: z.iso.datetime() });
export type Note = z.output<typeof note>;
export const summary = note.omit({ body: true });
export type Summary = z.output<typeof summary>;
/** One line of the history. */
export const version = summary.omit({ id: true }).extend({ author: z.string() });
export type Version = z.output<typeof version>;

/** The same for every way to write a word: capitals and accents make no difference. */
export const fold = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().toLowerCase();

/** Adds lines at the end, whatever was written there since. */
export function append(now: Content, text: string): Content {
  const next = body.safeParse(now.body ? `${now.body}\n${text}` : text);
  if (!next.success) throw new Refusal("invalid", "The note would be too long. Start another one.");
  return { ...now, body: next.data };
}

const STATUS = {
  invalid: 400,
  signed_out: 401,
  not_allowed: 403,
  not_found: 404,
  changed_since: 409,
} as const;
/** A no that the person or agent can act on. Its message says what to do. */
export class Refusal extends Error {
  readonly code: keyof typeof STATUS;
  readonly status: (typeof STATUS)[keyof typeof STATUS];
  constructor(code: keyof typeof STATUS, message: string) {
    super(message);
    this.code = code;
    this.status = STATUS[code];
  }
}
