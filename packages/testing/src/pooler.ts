/**
 * A pretend pooler in transaction mode, as hosted databases put in front of Postgres (PgBouncer, Neon, Supabase). Each
 * transaction gets another connection to the server, and what needs the same one again is refused.
 */
import { once } from "node:events";
import { createServer, Socket } from "node:net";
import pg from "pg";
import { atEnd, type Ending } from "./ending.ts";
import { portOf } from "./ports.ts";

/** Connections to the server. Fewer than a product has, so that some of its transactions wait. */
const TO_SERVER = 3;
const STARTUP = new Set(["user", "database", "client_encoding", "application_name"]);
const NEEDS_A_SESSION =
  /(?:^|;)\s*(?:set\s+(?!local\b|transaction\b|constraints\b)|listen\b|prepare\b|create\s+(?:local\s+)?temp|discard\b)|\bpg_(?:try_)?advisory_lock(?:_shared)?\b|\bset_config\([^)]*,\s*false\s*\)/i;

/** The whole messages in some bytes, and what is left of the next one. Each starts with a letter and its length. */
function messagesIn(bytes: Buffer): { whole: Buffer[]; rest: Buffer } {
  const whole: Buffer[] = [];
  let at = 0;
  while (bytes.length - at >= 5) {
    const end = at + 1 + bytes.readUInt32BE(at + 1);
    if (end > bytes.length) break;
    whole.push(bytes.subarray(at, end));
    at = end;
  }
  return { whole, rest: bytes.subarray(at) };
}
const kindOf = (message: Buffer) => message.toString("latin1", 0, 1);
/** No password is asked for, and the connection is ready. */
const SIGNED_IN = Buffer.from("R\0\0\0\x08\0\0\0\0Z\0\0\0\x05I", "latin1");
function refusal(why: string): Buffer {
  const body = Buffer.from(`SFATAL\0C08P01\0MThe pooler refuses ${why}\0\0`);
  const head = Buffer.alloc(5, "E");
  head.writeUInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}

/** The connections to the server, for everybody who is connected to the pooler. */
class Servers {
  readonly open = new Set<Socket>();
  readonly #url: string;
  #idle: Socket[] = [];
  readonly #waiting: ((server: Socket) => void)[] = [];
  #made = 0;
  constructor(url: string) {
    this.#url = url;
  }
  /** The one that was used longest ago, so that no two transactions in a row have the same. */
  async take(): Promise<Socket> {
    if (this.#made >= TO_SERVER) {
      const { promise, resolve } = Promise.withResolvers<Socket>();
      const free = this.#idle.shift();
      if (free) return free;
      this.#waiting.push(resolve);
      return promise;
    }
    this.#made += 1;
    // `pg` signs in. After that only its socket is used.
    const client = new pg.Client({ connectionString: this.#url });
    client.on("error", () => {});
    await client.connect();
    const connection: unknown = Reflect.get(client, "connection");
    const stream: unknown =
      typeof connection === "object" && connection && Reflect.get(connection, "stream");
    if (!(stream instanceof Socket)) throw new Error("`pg` has no socket where it was.");
    stream.removeAllListeners("data");
    this.open.add(stream);
    stream.once("close", () => {
      this.#made -= 1;
      this.open.delete(stream);
      this.#idle = this.#idle.filter((each) => each !== stream);
      const next = this.#waiting.shift();
      if (next) this.take().then(next, () => {});
    });
    return stream;
  }
  give(server: Socket) {
    const next = this.#waiting.shift();
    if (next) next(server);
    else this.#idle.push(server);
  }
}

/** One client of the pooler, until it goes. */
async function serve(client: Socket, servers: Servers): Promise<void> {
  let server: Socket | undefined;
  /** How many answers the server still owes. */
  let owed = 0;
  let begun = Buffer.alloc(0);
  const lost = () => client.destroy();
  const fromServer = (chunk: Buffer) => {
    client.write(chunk);
    const { whole, rest } = messagesIn(Buffer.concat([begun, chunk]));
    begun = Buffer.from(rest);
    for (const message of whole) {
      // "Ready", and with an I it is outside a transaction.
      if (kindOf(message) !== "Z") continue;
      owed -= 1;
      if (owed > 0 || message.toString("latin1", 5) !== "I" || !server) continue;
      const free = server;
      server = undefined;
      free.off("data", fromServer).off("close", lost);
      servers.give(free);
    }
  };
  client.once("close", () => server?.destroy());

  let sent = Buffer.alloc(0);
  let isKnown = false;
  for await (const chunk of client.iterator({ destroyOnReturn: false })) {
    if (!(chunk instanceof Buffer)) continue;
    sent = Buffer.concat([sent, chunk]);
    if (!isKnown) {
      // The first message has a length and no letter.
      if (sent.length < 8 || sent.length < sent.readUInt32BE(0)) continue;
      const first = sent.subarray(0, sent.readUInt32BE(0));
      sent = sent.subarray(first.length);
      const names = first.toString("utf8", 8).split("\0");
      const strange = names.find((name, at) => at % 2 === 0 && name && !STARTUP.has(name));
      if (strange) throw new Error(`the startup parameter ${strange}`);
      isKnown = true;
      client.write(SIGNED_IN);
    }
    const { whole, rest } = messagesIn(sent);
    sent = Buffer.from(rest);
    for (const message of whole) {
      const kind = kindOf(message);
      if (kind === "X") return;
      const words = kind === "Q" || kind === "P" ? message.toString("utf8", 5).split("\0") : [];
      const [name, text = ""] = kind === "Q" ? ["", words[0]] : words;
      if (name) throw new Error(`a named prepared statement: ${name}`);
      if (NEEDS_A_SESSION.test(text))
        throw new Error(`what needs a session: ${text.slice(0, 200)}`);
      if (!server) {
        server = await servers.take();
        if (client.destroyed) {
          server.destroy();
          return;
        }
        server.on("data", fromServer).once("close", lost);
      }
      if (kind === "Q" || kind === "S") owed += 1;
      server.write(message);
    }
  }
}

/** The address of a pooler in front of the database at `url`, until the end of the test. */
export async function pooled(t: Ending, url: string): Promise<string> {
  const servers = new Servers(url);
  const clients = new Set<Socket>();
  const listener = createServer({ noDelay: true }, (client) => {
    clients.add(client);
    client.on("error", () => {}).once("close", () => clients.delete(client));
    serve(client, servers)
      .catch((error: unknown) => {
        client.write(refusal(error instanceof Error ? error.message : String(error)));
      })
      .finally(() => client.end());
  }).listen(0, "127.0.0.1");
  await once(listener, "listening");
  atEnd(t, async () => {
    const closed = once(listener, "close");
    listener.close();
    for (const socket of [...clients, ...servers.open]) socket.destroy();
    await closed;
  });
  const through = new URL(url);
  through.host = `127.0.0.1:${portOf(listener)}`;
  return through.href;
}
