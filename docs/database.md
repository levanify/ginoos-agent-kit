# The database of a product

Every product keeps its data in Postgres, through `@agent-kit/database` (`packages/database`). The same SQL runs in two
places: on a server, or built into the process ([PGlite](https://pglite.dev)) for people who run one product by
themselves. A product adds the packed file to `vendor/`, as it does with `@agent-access/client`.

```ts
const db = await openDatabase({ url, name: "kanban", migrations: MIGRATIONS, pool, sqlite: OLD });
await db.transaction(async (sql) => { … }, { lock: `board:${id}` });
```

| `url` | What happens |
| --- | --- |
| `postgres://…` | That server. Each product has a database of its own, and all organisations share it |
| a folder | The built-in one. One process at a time, also between containers that share a volume: stop the product before a command that opens the same folder, or use a server. Docker Desktop does not pass this lock on for a folder of the computer that two containers share |
| `memory:`, or `:memory:` as in SQLite | The built-in one, gone when the process ends. For tests |
| the SQLite file of an earlier version | Its data moves once into `<file>.postgres`, and that is used from then on. The file stays as it was, and may be removed later |

## Settings that every product has

| Setting | |
| --- | --- |
| `DATABASE_URL` | A server. Without it, the product uses its folder or file, as before |
| `DATABASE_POOL` | Most connections to the server. 5 if not set |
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
- **Inside a transaction only use the `sql` it gives.** The database refuses anything else there. Do not wait for a
  model, a person or another server in a transaction either: it holds one of few connections.
- **Rules on rows** are the second lock on what an organisation may see. `roleStep` makes the role they hold for, and
  `transaction(…, { as })` works as that role. Roles belong to the whole server, so all databases of one product on it
  need the same login.
- **Say the order.** Postgres gives rows without `ORDER BY` in any order. For the order of letters that SQLite had,
  write `COLLATE "C"`.
- **Numbers** of type `bigint` and `numeric` come back as JavaScript numbers, which are exact up to 2^53.
- **Large files** go through `openFiles`: `upload` before the transaction, `save` in it. Without a bucket a file can have
  at most 200 MB. Call `sweep` now and then.

Test on both: `testDatabase()` from `@agent-kit/database/testing` gives `memory:`, or a new database on the server in
`TEST_DATABASE_URL` with a login that has no special rights.
