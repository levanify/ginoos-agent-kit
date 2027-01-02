# The database of a product

Every product keeps its data in Postgres, through `@miso-agent-stack/database` (`packages/database`). The same SQL runs in two
places: on a server, or built into the process ([PGlite](https://pglite.dev)) for people who run one product by
themselves. A product names it in its package.json as `workspace:*`, as it does with `@agent-access/client`.

```ts
const db = await openDatabase({ url, name: "kanban", migrations: MIGRATIONS, pool, sqlite: OLD });
await db.transaction(async (sql) => { … }, { lock: `board:${id}` });
```

A stand-in of your own for `Database`, `Sql` or `Transaction`, as in a test, needs the method `query` since 0.2.0. It gives
`{ rows, count }` of one statement.

| `url` | What happens |
| --- | --- |
| `postgres://…` | That server. Each product has a database of its own, and all organisations share it |
| a folder | The built-in one. One process at a time, also between containers that share a volume: stop the product before a command that opens the same folder, or use a server. Docker Desktop does not pass this lock on for a folder of the computer that two containers share |
| `memory:`, or `:memory:` as in SQLite | The built-in one, gone when the process ends. For tests |
| the SQLite file of an earlier version | Its data moves once into `<file>.postgres`, and that is used from then on. The file stays as it was, and may be removed later |

## With Effect

`@miso-agent-stack/database/effect` offers the same database to code that is written with [Effect](https://effect.website). It
needs `effect` 4.2.3, exactly. `@miso-agent-stack/database/effect/testing` has a layer with a fresh database for each test.

```ts
const DatabaseLive = Database.layer({ url, name: "kanban", migrations: MIGRATIONS, pool, sqlite: OLD });
const move = Effect.fn("Cards.move")(
  function* (id: CardId, to: Column) {
    const card = yield* cards.one("SELECT … WHERE id = $1", [id]); // const cards = db.rows(CardRow)
    …
  },
  (work, id) => db.transaction(work, { lock: `card:${id}` }),
);
```

| | |
| --- | --- |
| `Database` | `all`, `one`, `run`, `query`, `rows(schema)`, `transaction`, `lock`, `afterCommit`, `copy` |
| `Database.about(organization)` | Statements that must name `organization` and `$1` |
| `once` | A change that may be sent twice, with the table of `ONCE_STEP` or one of the product |
| `Jobs` | Slow work that survives a restart. Needs `JOBS_STEP`, and `JOBS_CALL_STEP` for the number of the call |
| `Files` | Large files. Needs `FILES_STEP`. The layer `Files.sweeping` clears up every hour |
| `repeating` | Work that a server does by itself every so often |
| `databaseSettings`, `bucketSettings` | The settings below |

- **A transaction inside a transaction joins it** as a savepoint. The connection belongs to the fiber, so an inner one
  cannot wait for the outer one, which is why the other entry refuses it. If the inner part fails and its error is
  caught, only that part is taken back. Nothing is saved before the outermost one is. An inner one cannot ask for other
  rights (`as`) or another `isolation`.
- **A statement beside an inner part waits for that part**, or it would be taken back with it. A part that itself waits
  for such a statement ends with `DatabaseUnavailable`.
- **A lock does not go with `repeatable read`**, because what is read after it would be older than the lock.
- **After a statement failed, Postgres refuses the rest of the transaction.** To go on after a `UniqueViolation`, put
  that statement in a `transaction` of its own.
- **Errors** that a caller can act on have a type: `DatabaseUnavailable`, `UniqueViolation`, `ConstraintViolation`,
  `LockTimeout` and `SerializationFailure`. Everything else is a defect. None repeats a value that somebody sent.
  `DatabaseUnavailable` with `maybeSaved` means that nobody knows: only repeat such a change through `once`.
- **An interruption takes a transaction back.** One statement by itself may still happen.
- **A handler of a job may run twice**, also at the same moment and also with `tries: 1`. Look first whether the work is
  done, and give the ID of the job to other systems as their idempotency key. Mail and turns of agents are never jobs.
  A worker that dies loses its job after half a minute, and that uses up a try. A stop gives the job back and does not.
- **A dead job** is in the log, in `jobs.dead()`, and `onDead` can note it in the product. If the note fails or takes
  longer than `longestNote` (30 seconds), it is tried again, and later jobs are told of meanwhile. `jobs.revive` starts a dead
  job again.
- **A job remembers the call that stored it**, if `JOBS_CALL_STEP` is among the steps, as a new one at the end. The log then
  has the number of the call as `call` for every try, for a dead job and for the try that did the work. It is the `trace`
  of Miso Agent Stack. Jobs without a number, and servers of the release before, go on as they did. A job that stores another
  job does not hand the number on.
- **Waiting for jobs does not keep a process alive**, only a job that is at work does, until its end is saved. A server
  stays up because it listens. A process that has nothing but workers needs `Layer.launch` with `NodeRuntime.runMain`.
  A job that waits for its next try runs after the next start.
- **The payload of a job stays for 30 days** after it is done, so put only IDs into it, and use `jobs.forget` when
  what it was about is erased.

- **Work in the background goes through `repeating`**: `yield* repeating("Looking for news", { every: "1 minute", longest:
  "30 seconds" }, look)` in a layer. After any error, and after a round that hangs, the next round comes, and the log has the
  error. A loop of your own ends at the first error that nobody expected, without a word.

Old and new code can share one open database: `Database.layerFrom(db)` makes the services from `openDatabase`, and
`db.promises` is the way back. `db.withPromises` runs old code in a transaction of new code, `db.join` new code in one of
old code. Never open one folder twice.

A product that opened PGlite itself until now gives its `extensions`, its own table of steps (`versions`) and its own
lock of the folder (`hold`), so that its older versions still understand the database. Both entries take these.

## Settings that every product has

| Setting | |
| --- | --- |
| `DATABASE_URL` | A server. Without it, the product uses its folder or file, as before |
| `DATABASE_POOL` | Most connections to the server, at least 1. 5 if not set |
| `SQLITE_FILE` | Fills a new, empty database on a server from the file of an earlier version |
| `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Where products with large files keep them. Without these, in the database |

The login needs no special rights. It has to own its database, and `CREATEROLE` if the product makes rules on rows.
Every statement runs in a way that a pooler such as PgBouncer allows in transaction mode.

## Rules

- **A migration that was released never changes.** Add one at the end. All that are missing run in one transaction, and
  servers that start at the same moment wait for the first one. While a new version starts, the old one still runs, so a
  column is removed one release after the last use of it.
- **What is written because of what was read needs a `lock`.** SQLite did one thing at a time. With Postgres another
  request can come between a read and a write. Name the lock after the smallest thing that must not change.
  `sql.lock` takes one more, later in the transaction. Take several in the same order everywhere.
- **Inside a transaction only use the `sql` it gives**, and not after its end. The database refuses anything else. With
  Effect there is no `sql`: every statement inside belongs to it. Do not wait for a model, a person or another server in
  a transaction either: it holds one of few connections.
- **Rules on rows** are the second lock on what an organisation may see. `roleStep` makes the role they hold for, and
  `transaction(…, { as })` works as that role. Roles belong to the whole server, so all databases of one product on it
  need the same login.
- **Say the order.** Postgres gives rows without `ORDER BY` in any order. For the order of letters that SQLite had,
  write `COLLATE "C"`.
- **One statement may take a minute**, also in a migration, and 30 seconds in a transaction. `longest` changes the first
  (milliseconds, with Effect a duration such as `"10 minutes"`), and `statement_timeout` in the settings of `as` the
  second.
- **With all connections in use, a request waits ten seconds** and then ends with `DatabaseUnavailable` (503), before
  anything was sent. `patience` changes that (milliseconds, with Effect a duration): `"Infinity"` waits as long as it
  takes, for a product whose large work holds all of them. Whoever is interrupted waits no longer. This is only about
  connections that are in use: a server that does not answer fails after ten seconds in any case. Before you choose
  `"Infinity"`, look that nothing in a transaction waits for work outside of it, because then both would wait for ever.
- **Numbers** of type `bigint` and `numeric` come back as JavaScript numbers, which are exact up to 2^53.
- **Large files** go through `openFiles`: `upload` before the transaction, `save` in it. Without a bucket a file can have
  at most 200 MB. Call `sweep` now and then, or with Effect add the layer `Files.sweeping`. A file that cannot be removed is left
  for the next day, and the others go.

Test on both: `testDatabase()` from `@miso-agent-stack/database/testing` gives `memory:`, or a new database on the server in
`TEST_DATABASE_URL` with a login that has no special rights. `failOnce(t, /INSERT INTO notes/)` breaks the connection at
that statement, once, and with `{ when: "after" }` it is saved and only the answer is lost. `jobsDone` of
`@miso-agent-stack/database/effect/testing` waits until all jobs are done. The rest is in the
[test kit](../packages/testing/README.md).
