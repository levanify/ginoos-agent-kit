/** Why CRM refused, and the HTTP status of each. Programs branch on the code, so a code never changes its meaning. */
export const REFUSALS = {
  /** The request itself is wrong. */
  invalid: 400,
  /** The token is missing or not valid (any more). */
  unauthorized: 401,
  /** A browser without a session, or with that of another member than X-Member names. Opening the page again leads to the sign-in. */
  signed_out: 401,
  forbidden: 403,
  /** There is no such record, or this person may not know that there is. */
  not_found: 404,
  unsupported: 405,
  /** Somebody changed the record since it was read. */
  stale: 409,
  /** The key was used for another request. */
  key_reused: 409,
  /** The key was used, and its receipt was withdrawn after a privacy change. */
  key_withdrawn: 409,
  too_large: 413,
  not_json: 415,
  internal: 500,
  /** Agent Access does not answer. */
  unavailable: 502,
} as const;
export type RefusalCode = keyof typeof REFUSALS;

/** An expected failure. The message says what a person or an agent can do about it. */
export class CrmError extends Error {
  readonly code: RefusalCode;
  readonly status: number;
  constructor(
    code: RefusalCode,
    message: string,
    status: number = REFUSALS[code],
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
export function refuse(code: RefusalCode, message: string): never {
  throw new CrmError(code, message);
}
