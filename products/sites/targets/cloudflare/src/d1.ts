import { attempt, type Sql, type SqlResult, type SqlValue, sqliteFailure } from "@agent-sites/core";
import type { D1Database } from "@cloudflare/workers-types";
import { Effect } from "effect";

export const d1Sql = (db: D1Database): Sql => ({
  dialect: "sqlite",
  batch: (statements) =>
    attempt(() =>
      db.batch<Record<string, SqlValue>>(
        statements.map(({ sql, params = [] }) => db.prepare(sql).bind(...params)),
      ),
    ).pipe(
      Effect.catchTag("LibraryFailed", sqliteFailure),
      Effect.map((answers) =>
        answers.map(({ results, meta }): SqlResult => ({
          rows: results,
          changes: meta.changes,
        })),
      ),
    ),
});
