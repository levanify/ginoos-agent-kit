/** How a statement that failed is known, for those who say what went wrong. */

export const GIVEN_UP =
  "Nothing was saved. A statement in this transaction failed before, and Postgres then takes back all of it.";

/** Errors from before there was a connection. Nothing was sent, whatever they say. */
export const unsent = new WeakSet<object>();
