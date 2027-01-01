/**
 * Stands between a program and its Postgres, and lets everything through. A test sees each statement and each save, and
 * can hold one, lose its answer or drop the connection at it. The program itself knows nothing of this.
 */
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { atEnd, type Ending } from "./ending.ts";
import { portOf } from "./ports.ts";
import { firstIn, kindOf, messagesIn, statementIn } from "./wire.ts";

export interface Statement {
  readonly text: string;
  /** How many rows it changed, or 1 for a new table. Set when its answer came. */
  rows: number;
}
/** A statement is found again by its text, and by how often the same one came before. */
export interface Place {
  readonly text: string;
  readonly nth: number;
}
/** `before`: it never arrives. `after`: it is done, and its answer is lost. In both the connection drops. */
export type Act = "pass" | "before" | "after";
interface Trap {
  readonly place: Place;
  left: number;
  readonly act: () => Act | Promise<Act>;
  readonly hit: () => void;
}
export interface Armed {
  /** Whether the statement came, as soon as that is known. */
  isHit(): boolean;
  readonly hit: Promise<void>;
  disarm(): void;
}
export interface Tap {
  /** For the program. */
  readonly url: string;
  /** What came since `work` began, without what `ignored` has. */
  watch<A>(work: () => Promise<A>): Promise<{ answer: A; statements: readonly Statement[] }>;
  /** Does something once, at the next statement of this place. */
  arm(place: Place, act: () => Act | Promise<Act>): Armed;
  /** Called after each save and before the program hears of it. With `false` it never does. */
  saved: ((texts: readonly string[]) => boolean | Promise<boolean>) | undefined;
  /** Until no statement came for a moment. */
  quiet(): Promise<void>;
  /** What the program does by itself, such as looking for work. It is no part of what an action does. */
  learnIdle(milliseconds: number): Promise<void>;
  isIdle(text: string): boolean;
}

const WRITES = /^(INSERT|UPDATE|DELETE|MERGE|COPY)\b.*?(\d+)$/;
const MAKES = /^(CREATE|ALTER|DROP|TRUNCATE)\b/;
const QUIET = 100;
const pause = (milliseconds: number) =>
  new Promise<void>((done) => {
    setTimeout(done, milliseconds);
  });

/** How many rows a statement changed, from the word that Postgres ends it with, such as `UPDATE 3`. */
function changedBy(word: string, text: string): number {
  const [, , count] = WRITES.exec(word) ?? [];
  if (count !== undefined) return Number(count);
  if (MAKES.test(word)) return 1;
  // `WITH new AS (INSERT …) SELECT …` ends with `SELECT 1`.
  const isHidden =
    word.startsWith("SELECT ") && /\b(insert\s+into|update|delete\s+from)\b/i.test(text);
  return isHidden ? Number(word.slice("SELECT ".length)) : 0;
}

export async function tapped(t: Ending, url: string): Promise<Tap> {
  const { hostname, port } = new URL(url);
  const sockets = new Set<Socket>();
  const traps = new Set<Trap>();
  const idle = new Set<string>();
  let seen: Statement[] | undefined;
  let last = 0;

  async function actAt(text: string): Promise<Act> {
    for (const trap of traps) {
      if (trap.place.text !== text) continue;
      trap.left -= 1;
      if (trap.left > 0) continue;
      traps.delete(trap);
      trap.hit();
      return trap.act();
    }
    return "pass";
  }

  function join(client: Socket) {
    const server = connect({ host: hostname.replace(/^\[|\]$/g, ""), port: Number(port || 5432) });
    for (const socket of [client, server])
      socket
        .setNoDelay(true)
        .on("error", () => {})
        .once("close", () => {
          sockets.delete(socket);
          client.destroy();
          server.destroy();
        });
    sockets.add(client).add(server);
    /** Sent, and not answered. Postgres answers in the same order. */
    const open: Statement[] = [];
    /** What the transaction changed, which is nothing until it is saved. */
    let changed: string[] = [];
    let isLost = false;

    const fromClient = async () => {
      let bytes = Buffer.alloc(0);
      let isKnown = false;
      for await (const chunk of client) {
        if (!(chunk instanceof Buffer)) continue;
        bytes = Buffer.concat([bytes, chunk]);
        if (!isKnown) {
          const first = firstIn(bytes);
          if (!first) continue;
          isKnown = true;
          bytes = bytes.subarray(first.length);
          server.write(first);
        }
        const { whole, rest } = messagesIn(bytes);
        bytes = Buffer.from(rest);
        for (const message of whole) {
          const text = statementIn(message)?.text.trim();
          if (text) {
            last = performance.now();
            const statement: Statement = { text, rows: 0 };
            if (!idle.has(text)) seen?.push(statement);
            const act = await actAt(text);
            last = performance.now();
            if (act === "before" || client.destroyed) {
              client.destroy();
              return;
            }
            if (act === "after") isLost = true;
            open.push(statement);
          }
          server.write(message);
        }
      }
    };
    const fromServer = async () => {
      let bytes = Buffer.alloc(0);
      for await (const chunk of server) {
        if (!(chunk instanceof Buffer)) continue;
        const { whole, rest } = messagesIn(Buffer.concat([bytes, chunk]));
        bytes = Buffer.from(rest);
        for (const message of whole) {
          last = performance.now();
          const kind = kindOf(message);
          const now = open[0];
          if (kind === "C" && now) {
            const word = message.toString("latin1", 5, message.length - 1);
            const rows = changedBy(word, now.text);
            now.rows += rows;
            if (rows) changed.push(now.text);
            if (word === "ROLLBACK") changed = [];
          }
          if (kind === "Z") {
            open.shift();
            const isSaved = message.toString("latin1", 5) === "I" && changed.length > 0;
            const texts = changed;
            if (isSaved) changed = [];
            const mayHear = !isSaved || !tap.saved || (await tap.saved(texts));
            if (isLost || !mayHear) {
              client.destroy();
              return;
            }
          }
          if (!isLost) client.write(message);
        }
      }
      client.end();
    };
    for (const work of [fromClient, fromServer]) work().catch(() => client.destroy());
  }
  const listener = createServer(join).listen(0, "127.0.0.1");
  await once(listener, "listening");
  atEnd(t, async () => {
    const closed = once(listener, "close");
    listener.close();
    for (const socket of sockets) socket.destroy();
    await closed;
  });
  const through = new URL(url);
  through.host = `127.0.0.1:${portOf(listener)}`;

  const tap: Tap = {
    url: through.href,
    saved: undefined,
    async watch(work) {
      await tap.quiet();
      const statements: Statement[] = [];
      seen = statements;
      try {
        const answer = await work();
        await tap.quiet();
        return { answer, statements };
      } finally {
        seen = undefined;
      }
    },
    arm(place, act) {
      const { promise, resolve } = Promise.withResolvers<void>();
      let isHit = false;
      const hit = () => {
        isHit = true;
        resolve();
      };
      const trap: Trap = { place, left: place.nth, act, hit };
      traps.add(trap);
      return { hit: promise, isHit: () => isHit, disarm: () => void traps.delete(trap) };
    },
    async quiet() {
      for (;;) {
        const since = performance.now() - last;
        if (since >= QUIET) return;
        await pause(QUIET - since);
      }
    },
    async learnIdle(milliseconds) {
      const statements: Statement[] = [];
      seen = statements;
      await pause(milliseconds);
      seen = undefined;
      for (const { text } of statements) idle.add(text);
    },
    isIdle: (text) => idle.has(text),
  };
  return tap;
}

/** Each statement with how many of the same came before. */
export function placesOf(
  statements: readonly Statement[],
): (Place & { readonly writes: boolean })[] {
  const count = new Map<string, number>();
  return statements.map(({ text, rows }) => {
    const nth = (count.get(text) ?? 0) + 1;
    count.set(text, nth);
    return { text, nth, writes: rows > 0 || /^COMMIT\b/i.test(text) };
  });
}
