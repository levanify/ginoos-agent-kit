/**
 * The records themselves: how one is named and recognised, and the only code that writes one, except for
 * the vector that the search needs (meaning.ts). Used by the engine (what is said outright), by distilling, by muting
 * and by restoring an export. Who may do it is decided there, and they call `oneWriter` first.
 */
import { randomBytes } from "node:crypto";
import { DateTime, Effect } from "effect";
import { Conflict, Invalid } from "../errors.js";
import {
  type FactChange,
  type FactKind,
  type FactStatus,
  type SavedRecord,
  TRUST,
} from "../types.js";
import { hidden, type View, visible, wordPrefix } from "./access.js";
import { query } from "./db.js";
import { isBack } from "./gone.js";
import type { FactRow } from "./records.js";
import { factText, hashText, toVector } from "./text.js";

const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

export const newId = (type: "e" | "f"): string =>
  `${type}_${[...randomBytes(12)].map((b) => ID_ALPHABET[b & 31]).join("")}`;

const factVector = (userId: string, text: string, project: string | null) =>
  toVector(wordPrefix(userId), `${text} ${project ?? ""}`);

export interface NewFact {
  userId: string;
  clientId: string | null;
  platform: string;
  space: string;
  project: string | null;
  text: string;
  kind: FactKind;
  trust: number;
  since: Date;
  requireActive?: boolean;
  replaces: readonly string[];
  sources: readonly string[];
  distilledBy: string | null;
  /** The connections nobody hears now. */
  muted: string[];
}

/**
 * The only way a new fact comes to exist. A change never edits: the new fact is added and the old one is
 * closed with a date. A less trusted fact cannot close a more trusted one; it is kept aside as
 * disputed for the user to settle, so one compromised agent cannot rewrite what the others know.
 */
export const insertFact = Effect.fnUntraced(function* (f: NewFact) {
  const text = factText(f.text);
  if (!text) return yield* new Invalid({ message: "A fact needs some text." });
  const old = f.replaces.length
    ? (yield* query<{ id: string; trust: number }>(
        `select id, trust from facts where user_id = $1 and space = $2 and status = 'active' and id = any($3::text[]) for update`,
        [f.userId, f.space, [...f.replaces]],
      )).rows
    : [];
  const stronger = old.filter((o) => o.trust > f.trust).sort((a, b) => b.trust - a.trust)[0];
  const status: FactStatus = stronger ? "disputed" : "active";
  const hash = hashText(text);
  const same = (yield* query<{
    id: string;
    trust: number;
    distilled_by: string | null;
    client_id: string | null;
  }>(
    `select id, trust, distilled_by, client_id from facts where user_id = $1 and space = $2 and coalesce(project, '') = coalesce($3, '') and text_hash = $4 and status = $5 limit 1`,
    [f.userId, f.space, f.project, hash, status],
  )).rows[0];
  if (f.requireActive && old.length !== new Set(f.replaces).size) {
    if (same) return same.id;
    return yield* new Invalid({
      message: "A fact changed or is unavailable. Recall it again before replacing it.",
    });
  }
  yield* isBack(f.userId, hash);
  let id = same?.id;
  // Something said outright stands on its own. That a conversation also mentions it does not tie it to that conversation.
  const outright = !f.distilledBy || same?.distilled_by === null;
  const unheard = f.muted.includes(same?.client_id ?? "");
  const sources = same && f.distilledBy && outright && !unheard ? [] : [...f.sources];
  if (same && id) {
    if (unheard) {
      // Only somebody nobody hears had said it. From now on it is what this one says.
      yield* query(
        "update facts set trust = $3, client_id = $4, platform = $5, distilled_by = $6, kind = $7, since = $8, said_at = null, disputes = $9 where user_id = $1 and id = $2",
        [
          f.userId,
          id,
          f.trust,
          f.clientId,
          f.platform,
          f.distilledBy,
          f.kind,
          f.since,
          stronger?.id ?? null,
        ],
      );
    } else {
      yield* saidAgain(f.userId, [id], f.since);
      if (!f.distilledBy)
        yield* query(
          "update facts set also_by = array_append(array_remove(also_by, $3::uuid), $3::uuid) where user_id = $1 and id = $2 and client_id <> $3::uuid",
          [f.userId, id, f.clientId],
        );
      if (f.trust > same.trust) {
        yield* query("update facts set trust = $3 where user_id = $1 and id = $2", [
          f.userId,
          id,
          f.trust,
        ]);
        // Said outright, or drawn from better words, it is theirs.
        if (!f.distilledBy || !outright)
          yield* query(
            "update facts set client_id = $3, platform = $4, distilled_by = $5 where user_id = $1 and id = $2",
            [f.userId, id, f.clientId, f.platform, f.distilledBy],
          );
      }
    }
    // It is believed again, whoever had replaced it.
    yield* query(
      "update facts set replaced_by = null, closed_by = null where user_id = $1 and id = $2",
      [f.userId, id],
    );
    if (unheard || (!f.distilledBy && f.trust > same.trust))
      yield* query("delete from fact_sources where user_id = $1 and fact_id = $2", [f.userId, id]);
  } else {
    id = newId("f");
    const { vector, length } = factVector(f.userId, text, f.project);
    yield* query(
      `insert into facts (user_id, id, text, kind, status, space, project, trust, client_id, platform, distilled_by, since, disputes, text_hash, terms, length, reviewed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::tsvector, $16, case when $11::text is null then null else now() end)`,
      [
        f.userId,
        id,
        text,
        f.kind,
        status,
        f.space,
        f.project,
        f.trust,
        f.clientId,
        f.platform,
        f.distilledBy,
        f.since,
        stronger?.id ?? null,
        hash,
        vector,
        length,
      ],
    );
  }
  // A distilled change may repeat what it replaced ("moved from X to Y"), so it also rests on where X came from.
  if (f.distilledBy && !stronger && !same) {
    sources.push(
      ...(yield* query<{ event_id: string }>(
        "select event_id from fact_sources where user_id = $1 and fact_id = any($2::text[])",
        [f.userId, old.map((o) => o.id)],
      )).rows.map((r) => r.event_id),
    );
  }
  for (const eventId of new Set(sources)) {
    yield* query(
      "insert into fact_sources (user_id, fact_id, event_id) values ($1, $2, $3) on conflict do nothing",
      [f.userId, id, eventId],
    );
  }
  if (!stronger)
    yield* closeFacts(
      f.userId,
      old.map((o) => o.id).filter((o) => o !== id),
      id,
      f.since,
      f.clientId,
    );
  return id;
});

/** The user said these again, which keeps them from fading behind newer ones. */
export const saidAgain = (userId: string, ids: string[], at: Date) =>
  query(
    `update facts set said_at = greatest(said_at, since, $3::timestamptz) where user_id = $1 and id = any($2::text[]) and status = 'active'`,
    [userId, ids, at],
  );

/** Close facts in favour of one that is still believed. `closedBy`: the connection that said so. Whoever disputed a closed fact now disputes its successor. */
export const closeFacts = Effect.fnUntraced(function* (
  userId: string,
  ids: string[],
  by: string,
  at: Date,
  closedBy: string | null,
) {
  if (!ids.length) return;
  const { rows } = yield* query<{ id: string }>(
    `update facts set status = 'superseded', until = greatest(since, $4::timestamptz), replaced_by = $3, closed_by = $5 where user_id = $1 and id = any($2::text[]) and status = 'active'
       and exists (select 1 from facts b where b.user_id = $1 and b.id = $3 and b.status = 'active') returning id`,
    [userId, ids, by, at, closedBy],
  );
  // What had come back because the one who replaced it is muted was there beside these, so it stands on its own now.
  yield* query(
    `update facts set replaced_by = null, closed_by = null where user_id = $1 and replaced_by = any($2::text[]) and status = 'active'`,
    [userId, rows.map((r) => r.id)],
  );
  yield* query(
    `update facts set disputes = $3 where user_id = $1 and disputes = any($2::text[]) and id <> $3`,
    [userId, rows.map((r) => r.id), by],
  );
});

/** Hide a fact, if it is there for whoever asks. Says whether it was. */
export const archiveFact = Effect.fnUntraced(function* (
  userId: string,
  id: string,
  from: { view: View; isOwner: boolean; space: string },
) {
  const { count } = yield* query(
    `update facts f set status = 'archived', until = coalesce(until, now()) where user_id = $1 and id = $2 and status <> 'archived'
           and ${visible("f", 3, 4)} and ($5 or f.space = $6)`,
    [userId, id, from.view.spaces, from.view.muted, from.isOwner, from.space],
  );
  if (!count) return false;
  yield* query("update facts set disputes = null where user_id = $1 and disputes = $2", [
    userId,
    id,
  ]);
  // As in `closeFacts`: what was there beside it stays, also when whoever had replaced it is heard again.
  yield* query(
    `update facts set replaced_by = null, closed_by = null where user_id = $1 and replaced_by = $2 and status = 'active'`,
    [userId, id],
  );
  return true;
});
/** The user changes a fact, or says that it is right. Gives the one that holds now: the same, or a new one if the words changed. */
export const reviseFact = Effect.fnUntraced(function* (
  by: Pick<NewFact, "userId" | "platform" | "muted"> & { clientId: string },
  old: FactRow,
  change: FactChange,
) {
  const { userId, clientId, platform, muted } = by;
  const { id } = old;
  const text = change.text === undefined ? old.text : factText(change.text);
  if (!text) return yield* new Invalid({ message: "A fact needs some text." });
  const kind = change.kind ?? old.kind;
  const project = change.project === undefined ? old.project : change.project;
  // The user has chosen: neither the fact it contradicted nor a rejected wording stays open.
  const settle = Effect.fnUntraced(function* (winner: string) {
    const now = yield* DateTime.nowAsDate;
    if (old.disputes)
      yield* closeFacts(
        userId,
        [old.disputes].filter((x) => x !== winner),
        winner,
        now,
        clientId,
      );
    yield* query(
      `update facts set status = 'superseded', until = greatest(since, now()), replaced_by = $3, disputes = null where user_id = $1 and id = $2 and id <> $3 and status = 'disputed'`,
      [userId, id, winner],
    );
  });
  const hash = hashText(text);
  if (hash !== hashText(old.text)) {
    // The sources come along, so that erasing a conversation also reaches facts edited since.
    const sources = (yield* query<{ event_id: string }>(
      "select event_id from fact_sources where user_id = $1 and fact_id = $2",
      [userId, id],
    )).rows.map((r) => r.event_id);
    const next = yield* insertFact({
      userId,
      clientId,
      platform,
      space: old.space,
      project,
      text,
      kind,
      trust: TRUST.confirmed,
      since: yield* DateTime.nowAsDate,
      replaces: [id],
      sources,
      distilledBy: null,
      muted,
    });
    yield* settle(next);
    return next;
  }
  const twin = yield* query<{ id: string }>(
    `select id from facts where user_id = $1 and space = $2 and coalesce(project, '') = coalesce($3, '') and text_hash = $4 and status = 'active' and id <> $5`,
    [userId, old.space, project, hash, id],
  );
  if (twin.count) return yield* new Conflict({ message: "The same fact is already there." });
  const { vector, length } = factVector(userId, text, project);
  yield* query(
    `update facts set status = 'active', trust = $3, kind = $4, project = $5, text = $6, terms = $7::tsvector, length = $8, embedding = null, embedding_model = null,
           until = null, replaced_by = null, disputes = null where user_id = $1 and id = $2`,
    [userId, id, TRUST.confirmed, kind, project, text, vector, length],
  );
  yield* settle(id);
  return id;
});

/** Put a fact of an export back as it was, with those of its turns that are here. Says whether it was missing. */
export const restoreFact = Effect.fnUntraced(function* (
  userId: string,
  r: Extract<typeof SavedRecord.Type, { type: "fact" }>,
) {
  const text = factText(r.text);
  const { vector, length } = factVector(userId, text, r.project);
  const { count } = yield* query(
    `insert into facts (user_id, id, text, kind, status, space, project, trust, platform, distilled_by, since, until, replaced_by, disputes, text_hash, terms, length, created_at, reviewed_at, said_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::tsvector, $17, $18, case when $19 then now() end, $20) on conflict do nothing`,
    [
      userId,
      r.id,
      text,
      r.kind,
      r.status,
      r.space,
      r.project,
      TRUST[r.trust],
      r.platform,
      r.model,
      r.since,
      r.until,
      r.replacedBy,
      r.disputes,
      hashText(text),
      vector,
      length,
      r.createdAt,
      r.reviewed,
      r.saidAt,
    ],
  );
  if (!count) return false;
  yield* query(
    "insert into fact_sources (user_id, fact_id, event_id) select $1, $2, id from events where user_id = $1 and (id = any($3::text[]) or source_key = any($4::text[]))",
    [userId, r.id, [...r.sources], [...r.turns]],
  );
  return true;
});

/** Remove facts for good. Gives what has to leave a mark. */
export const eraseFacts = Effect.fnUntraced(function* (userId: string, ids: string[]) {
  yield* query(
    "update facts set replaced_by = null where user_id = $1 and replaced_by = any($2::text[])",
    [userId, ids],
  );
  yield* query(
    "update facts set disputes = null where user_id = $1 and disputes = any($2::text[])",
    [userId, ids],
  );
  return yield* query<{ id: string; text_hash: string; status: string; until: Date | null }>(
    "delete from facts where user_id = $1 and id = any($2::text[]) returning id, text_hash, status, until",
    [userId, ids],
  );
});

/** A model has seen these beside the turns it read. */
export const reviewed = (userId: string, ids: string[]) =>
  query(
    "update facts set reviewed_at = now() where user_id = $1 and id = any($2::text[]) and reviewed_at is null",
    [userId, ids],
  );

/** What muted connections said goes to whoever else said it, and what was drawn from their turns is theirs. Gives those drawn ones. */
export const muteFacts = Effect.fnUntraced(function* (userId: string, muted: string[]) {
  const args = [userId, muted];
  // Whoever else said it still says it.
  yield* query(
    `update facts f set client_id = x.other, also_by = array_append(array_remove(f.also_by, x.other), f.client_id)
       from (select id, (select o from unnest(also_by) o where o::text <> all($2::text[]) limit 1) as other from facts where user_id = $1) x
      where f.user_id = $1 and x.id = f.id and x.other is not null and ${hidden("f", 2)}`,
    args,
  );

  // A fact is as muted as any turn it was drawn from.
  const { rows } = yield* query<{ id: string }>(
    `update facts f set client_id = x.client_id from (
       select distinct on (s.fact_id) s.fact_id, e.client_id from fact_sources s join events e on e.user_id = s.user_id and e.id = s.event_id
        where s.user_id = $1 and ${hidden("e", 2)} order by s.fact_id, e.id) x
      where f.user_id = $1 and f.id = x.fact_id and f.distilled_by is not null and f.trust < ${TRUST.confirmed} and not ${hidden("f", 2)} returning f.id`,
    args,
  );
  return rows.map((r) => r.id);
});
/** What only muted connections had replaced comes back, and what somebody who is heard had replaced is closed again. */
export const weighReplaced = Effect.fnUntraced(function* (userId: string, muted: string[]) {
  const args = [userId, muted];
  // Who replaced a fact, and who replaced that: whatever of it is heard, both the new fact and whoever said that it replaces. An active fact in this list was brought back below.
  const replaces = (alias: string) =>
    `not ${hidden("n", 2)} and (${alias}.closed_by is null or ${alias}.closed_by::text <> all($2::text[]))`;
  const chain = `with recursive chain(id, next, heard) as (
      select f.id, n.id, ${replaces("f")} from facts f join facts n on n.user_id = $1 and n.id = f.replaced_by where f.user_id = $1 and f.status in ('active', 'superseded') and not ${hidden("f", 2)}
      union select c.id, n.id, ${replaces("x")} from chain c join facts x on x.user_id = $1 and x.id = c.next join facts n on n.user_id = $1 and n.id = x.replaced_by where not c.heard)
    , replaced(id, heard) as (select id, bool_or(heard) from chain group by id)`;
  const back = (yield* query<{ id: string }>(
    `${chain} select distinct on (f.space, coalesce(f.project, ''), f.text_hash) f.id from facts f join replaced r on r.id = f.id
      where f.user_id = $1 and f.status = 'superseded' and not r.heard
        -- Said again since, and then forgotten, or replaced by somebody who is heard.
        and not exists (select 1 from facts x where x.user_id = $1 and x.id <> f.id and x.space = f.space and coalesce(x.project, '') = coalesce(f.project, '') and x.text_hash = f.text_hash
          and x.until >= f.until and (x.status = 'archived' or (x.status = 'superseded' and (x.closed_by::text <> all($2::text[]) or exists (select 1 from replaced h where h.id = x.id and h.heard)))))
      order by f.space, coalesce(f.project, ''), f.text_hash, f.until desc`,
    args,
  )).rows.map((r) => r.id);
  if (back.length) {
    // The muted one may have said the same words since. There is room for one, and it is the one that is heard.
    const twins = (yield* query<{ id: string; heir: string; muted: boolean }>(
      `select t.id, f.id as heir, ${hidden("t", 2)} as muted from facts f join facts t on t.user_id = $1 and t.status = 'active' and t.space = f.space and coalesce(t.project, '') = coalesce(f.project, '') and t.text_hash = f.text_hash
        where f.user_id = $1 and f.id = any($3::text[])`,
      [...args, back],
    )).rows;
    for (const { id, heir } of twins.filter((t) => t.muted)) {
      yield* query(
        "update facts set replaced_by = case when id = $3 then null when replaced_by = $2 then $3 else replaced_by end, disputes = case when disputes = $2 then $3 else disputes end where user_id = $1 and (id = $3 or replaced_by = $2 or disputes = $2)",
        [userId, id, heir],
      );
      yield* query("delete from facts where user_id = $1 and id = $2", [userId, id]);
    }
    const said = new Set(twins.filter((t) => !t.muted).map((t) => t.heir));
    yield* query(
      `update facts set status = 'active', until = null where user_id = $1 and id = any($2::text[])`,
      [userId, back.filter((id) => !said.has(id))],
    );
  }
  yield* query(
    `${chain} update facts f set status = 'superseded', until = greatest(f.since, n.since) from replaced r, facts n
      where f.user_id = $1 and f.id = r.id and r.heard and f.status = 'active' and n.user_id = $1 and n.id = f.replaced_by`,
    args,
  );
});
