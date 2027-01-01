/** A server that takes some connections and not others, as during a restart, or with a limit for the login. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { Cause, Exit, Schema } from "effect";
import pg from "pg";
import { DatabaseUnavailable } from "../src/effect/index.ts";
import { openDatabase } from "../src/index.ts";
import { ADD, atEnd, CARDS, newUrl, opened, titles, use } from "./effect-support.ts";

const SERVER = process.env.TEST_DATABASE_URL;
const onServer = { skip: !SERVER && "Needs a server" };

/** Stands before the server. `door` decides what happens to a new connection. */
async function gate(t: TestContext) {
  const url = new URL(await newUrl(t));
  const to = { host: url.hostname, port: Number(url.port || 5432) };
  const open = new Set<Socket>();
  const pass = (socket: Socket) => {
    const server = connect(to);
    open.add(server);
    server.on("error", () => socket.destroy()).on("close", () => socket.destroy());
    socket.on("close", () => server.destroy());
    socket.pipe(server);
    server.pipe(socket);
  };
  const at = { pass, door: pass, cutAll: () => {} };
  const front = createServer((socket) => {
    open.add(socket.on("error", () => {}));
    at.door(socket);
  });
  at.cutAll = () => {
    for (const each of open) each.destroy();
    open.clear();
  };
  front.listen(0, "127.0.0.1");
  await once(front, "listening");
  atEnd(t, async () => {
    at.cutAll();
    front.close();
  });
  const address = front.address();
  assert(typeof address === "object" && address);
  url.host = `127.0.0.1:${address.port}`;
  return { at, url: url.href };
}
/** All connections are gone, as after ten quiet seconds. The first new one is cut, the others take a moment. */
async function cutFirst(at: Awaited<ReturnType<typeof gate>>["at"]) {
  at.cutAll();
  // oxlint-disable-next-line kit/no-real-wait -- the driver does not tell when it has noticed that its connections are gone
  await pause(200);
  let isFirst = true;
  at.door = (socket) => {
    if (isFirst) socket.destroy();
    else setTimeout(() => at.pass(socket), 200);
    isFirst = false;
  };
}
function assertNotSent(exit: Exit.Exit<unknown, unknown>) {
  assert(Exit.isFailure(exit));
  const error = Cause.squash(exit.cause);
  assert(Schema.is(DatabaseUnavailable)(error));
  assert.equal(error.maybeSaved, false);
}
const failedOf = (all: PromiseSettledResult<unknown>[]) =>
  all.flatMap((each) => (each.status === "rejected" ? [String(each.reason.message)] : []));

test(
  "A connection that is cut fails for the one who asked for it, and not for those behind",
  onServer,
  async (t) => {
    const { at, url } = await gate(t);
    const db = await openDatabase({ url, name: "boards", migrations: [CARDS], pool: 3 });
    atEnd(t, () => db.close());
    await cutFirst(at);
    const all = await Promise.allSettled(
      Array.from({ length: 40 }, (_, n) =>
        n % 2 ? db.run(ADD, [`${n}`]) : db.transaction((sql) => sql.run(ADD, [`${n}`])),
      ),
    );
    assert.equal(failedOf(all).length, 1, failedOf(all).join("\n"));
    assert.equal((await db.all("SELECT 1 FROM cards")).length, 39);
  },
);

test(
  "Before there is a connection nothing was sent, and the error says so",
  onServer,
  async (t) => {
    const { at, url } = await gate(t);
    const app = await opened(t, { url, pool: 1 });
    await cutFirst(at);
    const add = use((db) => db.run(ADD, ["x"]));
    const all = await Promise.all(Array.from({ length: 10 }, () => app.runPromiseExit(add)));
    const failed = all.filter(Exit.isFailure);
    assert.equal(failed.length, 1);
    for (const exit of failed) assertNotSent(exit);
    assert.equal((await app.runPromise(titles)).length, 9);
  },
);

test(
  "When the server says nothing, those who waited as long hear it, and who came later still gets an answer",
  onServer,
  async (t) => {
    const { at, url } = await gate(t);
    const app = await opened(t, { url, pool: 2, patience: "Infinity" });
    at.cutAll();
    // oxlint-disable-next-line kit/no-real-wait -- the driver does not tell when it has noticed that its connections are gone
    await pause(200);
    at.door = () => {};
    const add = (title: string) => app.runPromiseExit(use((db) => db.run(ADD, [title])));
    const early = Promise.all(Array.from({ length: 8 }, () => add("early")));
    // oxlint-disable-next-line kit/no-real-wait -- the driver counts its ten seconds on the real clock
    await pause(5000);
    const late = add("late");
    // oxlint-disable-next-line kit/no-real-wait -- the driver counts its ten seconds on the real clock
    await pause(3000);
    // It answers again, but not to the attempts that are under way.
    at.door = at.pass;
    for (const exit of await early) {
      assertNotSent(exit);
    }
    assert(Exit.isSuccess(await late));
    assert.deepEqual(await app.runPromise(titles), ["late"]);
  },
);

test(
  "A login that may have fewer connections than the pool wants still gets most answers",
  onServer,
  async (t) => {
    const login = `few_${crypto.randomUUID().slice(0, 8)}`;
    const admin = new pg.Client({ connectionString: SERVER });
    await admin.connect();
    await admin.query(`CREATE ROLE ${login} LOGIN PASSWORD 'test' CONNECTION LIMIT 2`);
    // The last of all, because its database has to be gone.
    atEnd(t, () => admin.query(`DROP ROLE ${login}`).finally(() => admin.end()));
    const url = new URL(await newUrl(t));
    await admin.query(`ALTER DATABASE ${url.pathname.slice(1)} OWNER TO ${login}`);
    url.username = login;
    const db = await openDatabase({ url: url.href, name: "boards", migrations: [CARDS], pool: 4 });
    atEnd(t, () => db.close());
    const failed: string[] = [];
    for (let burst = 0; burst < 5; burst++) {
      await admin.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '${login}'`,
      );
      await pause(300);
      const all = Array.from({ length: 30 }, () => db.one("SELECT 1 AS n"));
      failed.push(...failedOf(await Promise.allSettled(all)));
    }
    for (const each of failed) assert.match(each, /too many connections for role/);
    // With 0.1.0, 30 to 38 of the 150 failed.
    assert(failed.length < 75, `${failed.length} of 150 failed`);
  },
);
