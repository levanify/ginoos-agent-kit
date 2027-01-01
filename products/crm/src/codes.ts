/** Why CRM refuses, and the HTTP status of each. Programs branch on the code, so a code never changes its meaning. */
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
  /** What is stored has changed since, or has this already. */
  conflict: 409,
  /** The key was used for another request. */
  key_reused: 409,
  /** The key was used, and its receipt was withdrawn after a privacy change. */
  key_withdrawn: 409,
  too_large: 413,
  not_json: 415,
  internal: 500,
  /** Agent Access does not answer. It is 503 when the database does not. */
  unavailable: 502,
  /** Somebody else is changing the same. Nothing was saved. */
  busy: 503,
} as const;
export type RefusalCode = keyof typeof REFUSALS;
export const isCode = (code: unknown): code is RefusalCode =>
  typeof code === "string" && Object.hasOwn(REFUSALS, code);
