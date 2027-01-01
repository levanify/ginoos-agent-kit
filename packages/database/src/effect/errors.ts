/**
 * What can go wrong with a database that a caller can act on. Everything else is a defect.
 *
 * `anywhere` says that every action can end this way, so that none has to list it.
 */
import { Schema } from "effect";
import { SqlError } from "effect/sql";
import { GIVEN_UP, unsent } from "../driver.ts";

type Brand = { readonly brand: unique symbol };
const TRY_AGAIN = "Try again in a moment.";

/** The connection was lost, or there was none. */
export class DatabaseUnavailable extends Schema.TaggedError<DatabaseUnavailable, Brand>()(
  "DatabaseUnavailable",
  {
    /** The connection was lost while something was saved, so it may be there. Only repeat what `once` protects. */
    maybeSaved: Schema.Boolean,
    /** The code of the network or of Postgres, such as ECONNREFUSED. For logs. */
    reason: Schema.String,
  },
  { httpApiStatus: 503 },
) {
  static readonly tag = "DatabaseUnavailable";
  static readonly status = 503;
  static readonly code = "unavailable";
  readonly status = 503;
  readonly code = "unavailable";
  readonly anywhere = true;
  override get message(): string {
    return this.maybeSaved
      ? "The database stopped answering. The change may have been saved."
      : "The database does not answer.";
  }
  get next(): string {
    return this.maybeSaved
      ? "Look whether it is there, or send the same change again with the same ID."
      : TRY_AGAIN;
  }
}
/** Something with this value is there already. `constraint` is the name of the rule in the database. */
export class UniqueViolation extends Schema.TaggedError<UniqueViolation, Brand>()(
  "UniqueViolation",
  { constraint: Schema.String, table: Schema.String },
  { httpApiStatus: 409 },
) {
  static readonly tag = "UniqueViolation";
  static readonly status = 409;
  static readonly code = "conflict";
  readonly status = 409;
  readonly code = "conflict";
  readonly anywhere = true;
  readonly next = "Read it again, then change what is there.";
  override get message(): string {
    return `This is there already (${this.constraint}).`;
  }
}
/** Another rule of the database refuses it. For `not_null`, the name is that of the column. */
export class ConstraintViolation extends Schema.TaggedError<ConstraintViolation, Brand>()(
  "ConstraintViolation",
  {
    kind: Schema.Literals(["foreign_key", "check", "not_null", "exclusion", "other"]),
    constraint: Schema.String,
    table: Schema.String,
  },
  { httpApiStatus: 409 },
) {
  static readonly tag = "ConstraintViolation";
  static readonly status = 409;
  static readonly code = "conflict";
  readonly status = 409;
  readonly code = "conflict";
  readonly anywhere = true;
  readonly next = "Read it again, then change what is there.";
  override get message(): string {
    return `This does not fit what is stored (${this.constraint}).`;
  }
}
/** Somebody else kept a lock for too long. Nothing was saved. */
export class LockTimeout extends Schema.TaggedError<LockTimeout, Brand>()(
  "LockTimeout",
  {},
  { httpApiStatus: 503 },
) {
  static readonly tag = "LockTimeout";
  static readonly status = 503;
  static readonly code = "busy";
  readonly status = 503;
  readonly code = "busy";
  readonly anywhere = true;
  readonly next = TRY_AGAIN;
  override get message(): string {
    return "Somebody else is changing this.";
  }
}
/** Two transactions could not both happen, and this is the one that was taken back. Run all of it again. */
export class SerializationFailure extends Schema.TaggedError<SerializationFailure, Brand>()(
  "SerializationFailure",
  {},
  { httpApiStatus: 503 },
) {
  static readonly tag = "SerializationFailure";
  static readonly status = 503;
  static readonly code = "busy";
  readonly status = 503;
  readonly code = "busy";
  readonly anywhere = true;
  readonly next = TRY_AGAIN;
  override get message(): string {
    return "Somebody else changed this at the same moment.";
  }
}
/** What any statement can fail with. */
export type DatabaseError =
  | DatabaseUnavailable
  | UniqueViolation
  | ConstraintViolation
  | LockTimeout
  | SerializationFailure;
/** For the errors that an action or a route lists. */
export const DatabaseErrors = [
  DatabaseUnavailable,
  UniqueViolation,
  ConstraintViolation,
  LockTimeout,
  SerializationFailure,
] as const;

/** Why a database could not be opened: another process has it, it is newer than this product, and the like. */
export class DatabaseNotOpened extends Schema.TaggedError<DatabaseNotOpened, Brand>()(
  "DatabaseNotOpened",
  { message: Schema.String },
) {}

/**
 * A defect: a statement that is wrong, has no right, took too long and so on. It names the statement and never what was
 * sent with it, because errors go into logs.
 */
export class QueryFailed extends Schema.TaggedError<QueryFailed, Brand>()("QueryFailed", {
  /** SQLSTATE, such as 42P01, or empty. */
  code: Schema.String,
  message: Schema.String,
}) {}

/** What Postgres and `pg` put into an error. `detail` and most messages repeat values, so they stop here. */
interface Raw {
  code?: unknown;
  message?: unknown;
  constraint?: unknown;
  table?: unknown;
  column?: unknown;
}
/** An error of Postgres without the values that it repeats. */
export class Failure {
  readonly code: string;
  readonly constraint: string;
  readonly table: string;
  readonly maybeSaved: boolean;
  constructor(code: string, raw: Raw, maybeSaved: boolean) {
    this.code = code;
    this.constraint = word(raw.constraint) || word(raw.column) || "unknown";
    this.table = word(raw.table) || "unknown";
    this.maybeSaved = maybeSaved;
  }
}
const word = (value: unknown) => (typeof value === "string" ? value : "");

/** Errors of the network, and those with which a server ends a connection or takes none. */
const LOST =
  /^(08...|57P0[1235]|53300|ECONN\w+|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)$/;
/** `pg` has no code for these. */
const LOST_WORDS =
  /^(Connection terminated|timeout exceeded when trying to connect|Query read timeout|Client has encountered a connection error|Client was closed|The database was busy)/;
/** Then nothing was sent, so nothing can have been saved. */
const NOT_SENT =
  /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|53300|57P03|timeout exceeded|Connection terminated due to connection timeout)/;
/** A code of Postgres. Those of the system, such as EPERM, have no digit. */
const SQLSTATE = /^(?=.*\d)[0-9A-Z]{5}$/;
/** About the statement itself, so they repeat only its own words. */
const ABOUT_THE_STATEMENT = /^(42|0A|25|3[BDF]|55|57)/;
/** Our own mistakes, without values. */
const SAFE_WORDS =
  /^(Cannot use a pool after|PGlite is clos|Transaction is closed|Nothing was saved)/;

/** The statement on one line, and not all of a long one. */
export const short = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 300 ? `${line.slice(0, 300)}…` : line;
};

export type Operation = "open" | "commit" | "statement" | "inside";
/** The error of Effect's own SQL client for what a driver threw. */
export function sqlErrorOf(thrown: unknown, operation: Operation, text = ""): SqlError.SqlError {
  const raw: Raw = typeof thrown === "object" && thrown !== null ? thrown : {};
  const code = word(raw.code);
  // The built-in database has its own words for this.
  const words = operation === "commit" && code === "25P02" ? GIVEN_UP : word(raw.message);
  // PgBouncer has the same code for a connection that it turns away.
  const isMiscounted = code === "08P01" && words.startsWith("bind message supplies");
  const isLost = !isMiscounted && (LOST.test(code) || (code === "" && LOST_WORDS.test(words)));
  const isSafe =
    isMiscounted ||
    ABOUT_THE_STATEMENT.test(code) ||
    SAFE_WORDS.test(words) ||
    // For whoever starts the product: what a step says with RAISE, and what SQLite and the system say.
    (operation === "open" && !isLost && (code === "P0001" || !SQLSTATE.test(code)));
  const said = isSafe ? words : isLost ? "The connection was lost" : "Postgres refused it";
  const message = `${said}${code && ` [${code}]`}${text && ` in: ${short(text)}`}`;
  const isSent = !unsent.has(raw) && !NOT_SENT.test(code || words);
  const maybeSaved =
    operation === "commit" || (operation === "statement" && !/^\s*select\b/i.test(text));
  const cause = new Failure(code, raw, maybeSaved && isSent);
  const about = { cause, message, operation };
  const reason = () => {
    if (isLost) return new SqlError.ConnectionError(about);
    if (code === "23505")
      return new SqlError.UniqueViolation({ ...about, constraint: cause.constraint });
    if (code.startsWith("23")) return new SqlError.ConstraintError(about);
    if (code.startsWith("28")) return new SqlError.AuthenticationError(about);
    if (code === "42501") return new SqlError.AuthorizationError(about);
    if (code.startsWith("42")) return new SqlError.SqlSyntaxError(about);
    if (code === "40001") return new SqlError.SerializationError(about);
    if (code === "40P01") return new SqlError.DeadlockError(about);
    if (code === "55P03") return new SqlError.LockTimeoutError(about);
    if (code === "57014") return new SqlError.StatementTimeoutError(about);
    return new SqlError.UnknownError(about);
  };
  return new SqlError.SqlError({ reason: reason() });
}

const KINDS = {
  "23503": "foreign_key",
  "23514": "check",
  "23502": "not_null",
  "23P01": "exclusion",
} as const;
const kindOf = (code: string) =>
  code in KINDS ? KINDS[code as keyof typeof KINDS] : ("other" as const);

/** Our own error for one of Effect's client, or the defect that it stands for. */
export function errorOf({ reason }: SqlError.SqlError): DatabaseError | QueryFailed {
  const { cause } = reason;
  const { code, constraint, table, maybeSaved } =
    cause instanceof Failure ? cause : new Failure("", {}, false);
  switch (reason._tag) {
    case "ConnectionError":
      return new DatabaseUnavailable({ maybeSaved, reason: code || "lost" });
    case "UniqueViolation":
      return new UniqueViolation({ constraint, table });
    case "ConstraintError":
      return new ConstraintViolation({ kind: kindOf(code), constraint, table });
    case "LockTimeoutError":
      return new LockTimeout();
    case "SerializationError":
    case "DeadlockError":
      return new SerializationFailure();
    default:
      return new QueryFailed({ code, message: reason.message ?? reason._tag });
  }
}
