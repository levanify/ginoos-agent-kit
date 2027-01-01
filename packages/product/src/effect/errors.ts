/** What a caller can do something about. Anything else that goes wrong is a defect: it is logged, and nobody outside sees it. */
import { Data, Schema } from "effect";

/** The least that an edge needs to answer. Every class made by `refusal` has it. */
export interface Refusal {
  readonly _tag: string;
  readonly status: number;
  /** The word that programs look at. */
  readonly code: string;
  readonly message: string;
  /** What to do now. It is said after the message. */
  readonly next?: string | undefined;
  /** Of a mistake of ours: the same short text as in the log. */
  readonly reference?: string | undefined;
  /** Goes out with the HTTP answer, such as `retry-after`. */
  readonly headers?: Readonly<Record<string, string>> | undefined;
}
export interface Said {
  readonly status: number;
  readonly code: string;
}
/** A class of errors, as an action lists it. */
export interface RefusalClass extends Schema.Constraint, Said {
  readonly tag: string;
  readonly Type: Refusal;
}

const said = { message: Schema.String, next: Schema.optionalKey(Schema.String) };
/** Lets the class that comes out have what every one of its errors has. */
// oxlint-disable-next-line typescript/no-explicit-any -- TypeScript takes a mixin only with `any[]`
export type Mixin<T> = new (...given: any[]) => T;

/**
 * A kind of refusal of this product:
 *
 *   export class NoteNotFound extends refusal<NoteNotFound>()("NoteNotFound", { status: 404, code: "not_found" }) {}
 *   return yield* new NoteNotFound({ message: "There is no such note.", next: "Call list_notes." });
 */
export const refusal =
  <Self>() =>
  <const Tag extends string, const Fields extends Schema.Struct.Fields = Record<never, never>>(
    tag: Tag,
    { status, code, fields }: Said & { readonly fields?: Fields },
  ) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript does not know what comes of two objects when one has any fields
    const own = { ...said, ...fields } as typeof said & Fields;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `httpApiStatus` is a note, and the type of the notes needs all `Fields`
    const Class = Schema.TaggedError<Self>()(tag, own, { httpApiStatus: status } as never);
    Object.defineProperties(Class, {
      ...{ tag: { value: tag }, status: { value: status }, code: { value: code } },
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- its type can also be a text that says what is missing
    Object.defineProperties((Class as unknown as { prototype: object }).prototype, {
      status: { value: status },
      code: { value: code },
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the lines above gave it these fields
    return Class as typeof Class & Mixin<Said> & Said & { readonly tag: Tag };
  };

export class Invalid extends refusal<Invalid>()("Invalid", { status: 400, code: "invalid" }) {}
export class SignedOut extends refusal<SignedOut>()("SignedOut", {
  status: 401,
  code: "signed_out",
}) {}
export class NotAllowed extends refusal<NotAllowed>()("NotAllowed", {
  status: 403,
  code: "not_allowed",
}) {}
export class NotFound extends refusal<NotFound>()("NotFound", { status: 404, code: "not_found" }) {}
export class Conflict extends refusal<Conflict>()("Conflict", { status: 409, code: "conflict" }) {}
export class TooLarge extends refusal<TooLarge>()("TooLarge", { status: 413, code: "too_large" }) {}
export class TooMany extends refusal<TooMany>()("TooMany", { status: 429, code: "too_many" }) {}
/** Something that we need does not answer. That can happen to every action, so none lists it. */
export class Unavailable extends refusal<Unavailable>()("Unavailable", {
  status: 503,
  code: "unavailable",
}) {
  readonly anywhere = true;
}

/** Ends a request with this answer, such as a redirect to the sign-in page. */
export class Respond extends Data.TaggedError("Respond")<{ readonly response: Response }> {}

export const isRefusal = (error: unknown): error is Refusal =>
  typeof error === "object" &&
  error !== null &&
  "status" in error &&
  typeof error.status === "number" &&
  "code" in error &&
  typeof error.code === "string" &&
  "message" in error &&
  typeof error.message === "string";

/** The message with what to do next. */
export const sayRefusal = ({ message, next }: Pick<Refusal, "message" | "next">): string =>
  next === undefined ? message : `${message} ${next}`;
