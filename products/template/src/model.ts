/** What a note is, and how something about it is refused. Nothing here knows the database, the network or who asks. */
import { int, isoDateTime, refusal, trimmed, uuid } from "@miso-agent-stack/product/effect";
import { Schema } from "effect";

export const NoteId = uuid.pipe(Schema.brand("NoteId"));
export type NoteId = typeof NoteId.Type;
export const Revision = int.check(Schema.isGreaterThan(0));
export const Title = trimmed.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(200));
export const Body = Schema.String.check(Schema.isMaxCodePoints(20_000));

/** What people and agents can change. */
export interface Content {
  readonly title: string;
  readonly body: string;
}
const summary = { id: NoteId, revision: Revision, title: Title, updated: isoDateTime };
export const Summary = Schema.Struct(summary);
export type Summary = typeof Summary.Type;
export const Note = Schema.Struct({ ...summary, body: Body });
export type Note = typeof Note.Type;
/** One line of the history. */
export const Version = Schema.Struct({
  revision: Revision,
  title: Title,
  author: Schema.String,
  updated: isoDateTime,
});
export type Version = typeof Version.Type;

/** Says the same about a note that is not there and one that is not shared. */
export class NoteNotFound extends refusal<NoteNotFound>()("NoteNotFound", {
  status: 404,
  code: "not_found",
}) {}
export class ChangedSince extends refusal<ChangedSince>()("ChangedSince", {
  status: 409,
  code: "changed_since",
}) {}
