/**
 * What a muted connection wrote is hidden by access.ts wherever somebody reads. This is about what else it did, which must
 * not go on hiding or replacing what others wrote. Doing it twice changes nothing, and everything comes back when the
 * connection is heard again.
 */

import { Effect } from "effect";
import { hidden } from "./access.js";
import { admin, query } from "./db.js";
import { muteFacts, weighReplaced } from "./facts.js";

/** The connections of a memory that nobody hears now. Asked as the owner of the database, because the role of a request does not see connections. */
export const mutedIn = (userId: string) =>
  Effect.map(
    admin.query<{ id: string }>(
      "select id::text from clients where user_id = $1 and muted_at is not null",
      [userId],
    ),
    ({ rows }) => rows.map((r) => r.id),
  );

/** `muted` holds the connections that are muted now, and `added` the one that just became so. Needs `oneWriter`. */
export const settleMuted = Effect.fnUntraced(function* (
  userId: string,
  muted: string[],
  added: string | null = null,
) {
  const drawn = yield* muteFacts(userId, muted);
  // As with erasing, the other turns they were drawn from are read again.
  yield* query(
    `update events e set distilled_at = null where user_id = $1 and not sealed and not ${hidden("e", 2)} and id in (select event_id from fact_sources where user_id = $1
       and (fact_id = any($3::text[]) or fact_id in (select id from facts where user_id = $1 and client_id::text = $4)))`,
    [userId, muted, drawn, added],
  );
  yield* weighReplaced(userId, muted);
});
