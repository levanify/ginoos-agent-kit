/** Memories, and the agents connected to each. Runs before a request's user is known, so as the database owner. */
import { randomUUID } from "node:crypto";
import { Clock, Effect } from "effect";
import { Conflict, Forbidden, NotFound } from "../errors.js";
import { read } from "../input.js";
import {
  ClientChange,
  DEFAULT_SPACE,
  type Channel,
  type Client,
  type Given,
  type Role,
  type Scope,
} from "../types.js";
import type { View } from "./access.js";
import { admin, asDatabaseOwner, asUser, oneWriter, query } from "./db.js";
import { mutedIn, settleMuted } from "./muting.js";
import type { Whose } from "./whose.js";

/** Who is asking. Everything the engine allows or refuses follows from this. */
export interface Principal {
  /** The memory: one person's, alone or in one organization. */
  userId: string;
  clientId: string;
  delegated?: boolean;
  role: Role;
  channel: Channel;
  scopes: readonly Scope[];
  platform: string;
  writeSpace: string;
  /** null: every space. Only the owner has that. */
  readSpaces: string[] | null;
}

/** An agent as it introduces itself. `name` and `platform` count the first time it comes; the user can change the name. */
export interface Caller {
  delegated?: boolean;
  id: string;
  name: string;
  platform: string;
  channel: "hook" | "mcp";
  scopes: readonly Scope[];
}

interface ClientRow {
  id: string;
  user_id: string;
  agent: string | null;
  name: string;
  platform: string;
  write_space: string;
  read_spaces: string[];
  created_at: Date;
  last_seen_at: Date | null;
  muted_at: Date | null;
}
const toClient = (r: ClientRow): Client => ({
  id: r.id,
  name: r.name,
  platform: r.platform,
  writeSpace: r.write_space,
  readSpaces: r.read_spaces,
  createdAt: r.created_at.toISOString(),
  lastSeenAt: r.last_seen_at?.toISOString() ?? null,
  mutedAt: r.muted_at?.toISOString() ?? null,
});

const LAST_SEEN_EVERY_MS = 60_000;

const readClientChange = read(ClientChange);

/** Made when somebody first comes. Two requests may be first at once. */
const made = <T extends object, E, R, E2, R2>(
  find: Effect.Effect<{ rows: T[] }, E, R>,
  make: Effect.Effect<unknown, E2, R2>,
) =>
  Effect.gen(function* () {
    const known = (yield* find).rows[0];
    if (known) return known;
    yield* make;
    const own = (yield* find).rows[0];
    return own ?? (yield* Effect.die(new Error("What was just made is not there.")));
  });

const memoryFor = ({ person, organization }: Whose) =>
  Effect.map(
    made(
      admin.query<{ id: string }>(
        "select id from users where person = $1 and organization is not distinct from $2",
        [person, organization],
      ),
      Effect.suspend(() =>
        admin.query(
          "insert into users (id, person, organization) values ($1, $2, $3) on conflict do nothing",
          [randomUUID(), person, organization],
        ),
      ),
    ),
    ({ id }) => id,
  );

const client = (
  userId: string,
  agent: string | null,
  { name, platform }: { name: string; platform: string },
) =>
  made(
    admin.query<ClientRow>(
      "select * from clients where user_id = $1 and agent is not distinct from $2",
      [userId, agent],
    ),
    Effect.suspend(() =>
      admin.query(
        "insert into clients (id, user_id, agent, name, platform, write_space, read_spaces) values ($1, $2, $3, $4, $5, $6, array[$6]) on conflict do nothing",
        [randomUUID(), userId, agent, name, platform, DEFAULT_SPACE],
      ),
    ),
  );

/** The user in person. */
export const forPerson = Effect.fn("Connections.forPerson")(function* (whose: Whose) {
  const userId = yield* memoryFor(whose);
  const row = yield* client(userId, null, { name: "You", platform: "agent-memory" });
  return {
    userId,
    clientId: row.id,
    role: "owner",
    channel: "owner",
    scopes: ["read", "write"],
    platform: row.platform,
    writeSpace: DEFAULT_SPACE,
    readSpaces: null,
  } satisfies Principal;
});

const MUTED = "The user muted this connection.";
/** An agent that the user allowed. Its spaces, and whether it is muted, are the user's choice here. */
export const forAgent = Effect.fn("Connections.forAgent")(function* (whose: Whose, agent: Caller) {
  const userId = yield* memoryFor(whose);
  const row = yield* client(userId, agent.id, agent);
  if (agent.delegated && row.muted_at) return yield* new Forbidden({ message: MUTED });
  if (
    !row.last_seen_at ||
    (yield* Clock.currentTimeMillis) - row.last_seen_at.getTime() > LAST_SEEN_EVERY_MS
  )
    yield* admin.query("update clients set last_seen_at = now() where id = $1", [row.id]);
  const who: Principal = {
    userId,
    clientId: row.id,
    ...(agent.delegated && { delegated: true }),
    role: "agent",
    channel: agent.channel,
    scopes: agent.scopes,
    platform: row.platform,
    writeSpace: row.write_space,
    readSpaces: row.read_spaces,
  };
  return who;
});

/**
 * What a connection may see, at the moment when something is saved: the user may have changed it since the request came
 * in. Whoever changes it waits for `oneWriter` too, so after that it holds until all is saved.
 */
export const stillAllowed = Effect.fn("Connections.stillAllowed")(function* (who: Principal) {
  const row = (yield* asDatabaseOwner(
    // The memory itself can go, and then all in it does.
    query<ClientRow>("select * from clients where user_id = $1 and id = $2 for key share", [
      who.userId,
      who.clientId,
    ]),
  )).rows[0];
  if (who.delegated && row?.muted_at) return yield* new Forbidden({ message: MUTED });
  const reads = row?.read_spaces ?? [];
  const isNarrower =
    who.readSpaces !== null &&
    (who.writeSpace !== row?.write_space || who.readSpaces.some((space) => !reads.includes(space)));
  if (!row || isNarrower)
    return yield* new Conflict({
      message: "The user has just changed what this connection may do. Try again.",
    });
  return {
    spaces: who.readSpaces,
    muted: yield* asDatabaseOwner(mutedIn(who.userId)),
  } satisfies View;
});

/** The other way round, for work that starts from what is stored. */
export const whose = (userId: string) =>
  Effect.map(
    admin.query<Whose>("select person, organization from users where id = $1", [userId]),
    ({ rows }) => rows[0] ?? null,
  );

export const list = (userId: string) =>
  Effect.map(
    admin.query<ClientRow>(
      "select * from clients where user_id = $1 and agent is not null order by created_at",
      [userId],
    ),
    ({ rows }) => rows.map(toClient),
  );

export const update = Effect.fn("Connections.update")(function* (
  userId: string,
  id: string,
  input: Given<ClientChange>,
) {
  const change = yield* Effect.fromResult(readClientChange(input));
  return yield* asUser(userId)(
    Effect.gen(function* () {
      yield* oneWriter;
      const row = (yield* asDatabaseOwner(
        query<ClientRow>(
          `update clients set name = coalesce($3, name), write_space = coalesce($4, write_space), read_spaces = coalesce($5::text[], read_spaces),
       muted_at = case when $6::boolean is null then muted_at when $6 then coalesce(muted_at, now()) else null end
     where user_id = $1 and id::text = $2 and agent is not null returning *`,
          [
            userId,
            id,
            change.name ?? null,
            change.writeSpace ?? null,
            change.readSpaces ? [...change.readSpaces] : null,
            change.muted ?? null,
          ],
        ),
      )).rows[0];
      if (!row) return yield* new NotFound({ message: "No such connection." });
      if (change.muted !== undefined) yield* settle(userId, change.muted ? id : null);
      return toClient(row);
    }),
  );
});

/** Needs `oneWriter`. */
const settle = Effect.fnUntraced(function* (userId: string, added: string | null = null) {
  const muted = yield* asDatabaseOwner(mutedIn(userId));
  yield* settleMuted(userId, muted, added);
});
/** Memories in which somebody is muted, brought to what muting means now. Older versions left more behind. */
export const settleAll = Effect.flatMap(
  admin.query<{ user_id: string }>(
    "select distinct user_id from clients where muted_at is not null",
  ),
  ({ rows }) =>
    Effect.forEach(
      rows,
      ({ user_id }) => asUser(user_id)(Effect.andThen(oneWriter, settle(user_id))),
      { concurrency: 1, discard: true },
    ),
);

/** Everything in one memory, gone. The foreign keys take it with them. */
export const erase = (userId: string) =>
  Effect.asVoid(admin.query("delete from users where id = $1", [userId]));
