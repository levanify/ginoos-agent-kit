import type { Access, Comment, Field, Form, Row, Table, Value, View, Workflow } from "./model.ts";
import type { Json } from "./tree.ts";

interface Parts {
  readonly table: Table;
  readonly field: Field;
  readonly record: Row;
  readonly view: View;
  readonly form: Form;
  readonly workflow: Workflow;
  readonly comment: Comment;
  readonly access: Access;
  readonly value: Value;
}
/** What a step put at a place or took away there, as what stands at such a place. Nothing if there was nothing. */
export const savedAs = <Kind extends keyof Parts>(part: Json | undefined): Parts[Kind] | null =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- steps are made of parts of a base, and reading each again would refuse what an earlier version saved
  (part ?? null) as Parts[Kind] | null;

/** What was typed, sent or kept as the value of a cell. Nothing is a blank cell. */
export const cellOf = (value: Json | undefined): Value | undefined =>
  savedAs<"value">(value) ?? undefined;
/** A field again, after a part was added or taken away. Whoever does that knows what its kind can have. */
export const asField = (parts: object): Field =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the types cannot follow a part through all kinds of fields
  parts as Field;
