/**
 * No internet in tests. Everything that Node sends goes through `Socket.connect`, `dgram` or `dns`: `fetch`, `node:http`,
 * the clients of databases, mail and storage. So they are what is replaced here, and not `fetch`.
 */
import dgram from "node:dgram";
import dns from "node:dns";
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import threads, { type WorkerOptions } from "node:worker_threads";

/** The name of the setting with the file where programs that a test starts write what they tried. */
export const REPORT = "AGENT_KIT_ATTEMPTS";
/** And the one with the other hosts that they may reach, with commas between. */
export const HOSTS = "AGENT_KIT_TEST_HOSTS";
interface Attempt {
  /** `api.example.com:443` */
  readonly to: string;
  /** Where in the code. */
  readonly stack: string;
}
interface State {
  readonly attempts: Attempt[];
  readonly allowed: Set<string>;
  /** Set in the process of the test. Without it, this is a program that a test started. */
  report?: string;
}
declare global {
  var agentKitInternet: State | undefined;
}

/** Addresses of this computer. The list also knows an IPv4 address that is written as one of IPv6. */
const HERE = new net.BlockList();
HERE.addSubnet("127.0.0.0", 8);
HERE.addAddress("0.0.0.0");
for (const address of ["::1", "::"]) HERE.addAddress(address, "ipv6");
/** `127.1`, `0x7f000001` and `2130706433` are addresses too, and `URL` reads them as the system does. */
const SHORT = /^(0x[\da-f]+|\d+)(\.(0x[\da-f]+|\d+)){0,3}$/i;
/** Whether this name or address means this computer, however it is written. */
export function isThisComputer(host: string): boolean {
  if (/^(.+\.)?localhost$/i.test(host)) return true;
  const address = SHORT.test(host) ? (URL.parse(`http://${host}`)?.hostname ?? "") : host;
  const family = net.isIP(address);
  return family > 0 && HERE.check(address, family === 6 ? "ipv6" : "ipv4");
}
const isHere = (state: State, host: string) => isThisComputer(host) || state.allowed.has(host);

/** What somebody hears who has no internet, so that the code does what it would do then. */
function refuse(state: State, to: string): Error {
  const error = Object.assign(new Error(`Tests have no internet: ${to}`), { code: "ENETUNREACH" });
  const attempt = { to, stack: error.stack ?? "" };
  const file = process.env[REPORT];
  if (state.report === undefined && file) appendFileSync(file, `${JSON.stringify(attempt)}\n`);
  else state.attempts.push(attempt);
  return error;
}

type Work = (...given: unknown[]) => unknown;
const isWork = (value: unknown): value is Work => typeof value === "function";
const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
/** Puts another function in the place of one, which the other gets. */
function replace(
  holder: object,
  name: string,
  make: (before: Work) => (self: object, given: unknown[]) => unknown,
) {
  const before: unknown = Reflect.get(holder, name);
  if (!isWork(before)) return;
  const instead = make(before);
  Reflect.set(holder, name, function (this: object, ...given: unknown[]) {
    return instead(this, given);
  });
}

function replaceConnect(state: State) {
  const original: unknown = dns.lookup;
  replace(net.Socket.prototype, "connect", (connect) => (self, given) => {
    // `net.connect` hands on a list with the options, and `pg` calls `connect(port, host)`.
    const first: unknown = Array.isArray(given[0]) ? given[0][0] : given[0];
    const isObject = typeof first === "object" && first !== null;
    const host = isObject ? fieldOf(first, "host") : given[1];
    const isFile = isObject ? fieldOf(first, "path") : Number.isNaN(Number(first));
    if (isFile || typeof host !== "string" || isHere(state, host))
      return Reflect.apply(connect, self, given);
    const to = `${host}:${String(isObject ? fieldOf(first, "port") : first)}`;
    const lookup = fieldOf(first, "lookup");
    if (isObject && isWork(lookup) && lookup !== original && lookup !== dns.lookup) {
      // A test can send any name to its own server this way. So the address counts, and not the name.
      const looked = (name: unknown, options: unknown, done: Work) =>
        lookup(name, options, (error: unknown, found: unknown, family: unknown) => {
          const all: unknown[] = Array.isArray(found)
            ? found.map((each) => fieldOf(each, "address"))
            : [found];
          const isOutside = !error && !all.every((each) => isHere(state, String(each)));
          return isOutside ? done(refuse(state, to)) : done(error, found, family);
        });
      return Reflect.apply(connect, self, [{ ...first, lookup: looked }, ...given.slice(1)]);
    }
    const error = refuse(state, to);
    if (self instanceof net.Socket) process.nextTick(() => self.destroy(error));
    return self;
  });
}

function replaceDns(state: State) {
  const ask = (name: string) => (before: Work) => (self: object, given: unknown[]) => {
    const host = String(given[0]);
    // An address needs no question.
    if (isHere(state, host) || (name === "lookup" && net.isIP(host)))
      return Reflect.apply(before, self, given);
    const error = refuse(state, `${host} (DNS)`);
    const done = given.at(-1);
    if (!isWork(done)) return Promise.reject(error);
    return process.nextTick(done, error);
  };
  const names = (holder: object) =>
    Object.getOwnPropertyNames(holder).filter((name) => /^(lookup|resolve|reverse)/.test(name));
  for (const holder of [
    dns,
    dns.promises,
    dns.Resolver.prototype,
    Object.getPrototypeOf(dns.Resolver.prototype),
    dns.promises.Resolver.prototype,
    Object.getPrototypeOf(dns.promises.Resolver.prototype),
  ] as object[])
    for (const name of names(holder)) replace(holder, name, ask(name));
}

/** What a program or a worker loads before its own code. */
export const CHILD = new URL(`./child${extname(import.meta.url)}`, import.meta.url);
/** What a worker would take over by itself. Node's test runner has more options, and a worker refuses those. */
const usual = () =>
  process.execArgv.flatMap((word, at, all) => {
    const isPair = /^(--(import|require|loader|conditions)|-r|-C)$/.test(word);
    if (isPair) return [word, all[at + 1] ?? ""];
    return /^--(import|require|loader|conditions)=/.test(word) ? [word] : [];
  });
/** A worker has modules of its own, and would know nothing of this. */
function replaceWorkers() {
  threads.Worker = class extends threads.Worker {
    constructor(file: string | URL, { execArgv = usual(), ...more }: WorkerOptions = {}) {
      // `--import` does nothing for a worker that gets its code as a text.
      super(file, { ...more, execArgv: [...execArgv, "--require", fileURLToPath(CHILD)] });
    }
  };
}

function replaceDatagrams(state: State) {
  for (const name of ["send", "connect"])
    replace(dgram.Socket.prototype, name, (before) => (self, given) => {
      // The first is the message or the port, and the address is the only other text.
      const host = given.slice(1).find((each) => typeof each === "string");
      if (host === undefined || isHere(state, host)) return Reflect.apply(before, self, given);
      const error = refuse(state, `${host} (UDP)`);
      const done = given.at(-1);
      if (isWork(done)) process.nextTick(done, error);
      else if (self instanceof dgram.Socket) process.nextTick(() => self.emit("error", error));
      return undefined;
    });
}

/** Once for each process, also if two copies of this file are loaded. */
export function blockInternet(allowed: Iterable<string> = []): State {
  const known = globalThis.agentKitInternet;
  const given = process.env[HOSTS]?.split(",") ?? [];
  const state = known ?? { attempts: [], allowed: new Set(given) };
  for (const host of allowed) state.allowed.add(host);
  if (known) return state;
  globalThis.agentKitInternet = state;
  replaceConnect(state);
  replaceDns(state);
  replaceDatagrams(state);
  replaceWorkers();
  // For those who write `import { lookup } from "node:dns/promises"`.
  syncBuiltinESMExports();
  return state;
}

/** Lets one more host through until the function that it gives is called. Without a guard all are. */
export function allowHost(host: string): () => void {
  const allowed = globalThis.agentKitInternet?.allowed;
  if (!allowed || allowed.has(host)) return () => {};
  allowed.add(host);
  return () => void allowed.delete(host);
}

/** Collects here what this process and the programs that it starts try. */
export function collect(state: State): void {
  if (state.report !== undefined) return;
  const file = join(tmpdir(), `agent-kit-attempts-${crypto.randomUUID()}`);
  state.report = file;
  process.env[REPORT] = file;
  process.on("exit", () => rmSync(file, { force: true }));
}

const isAttempt = (value: unknown): value is Attempt =>
  typeof fieldOf(value, "to") === "string" && typeof fieldOf(value, "stack") === "string";
/** All attempts since the last call. */
export function takeAttempts(): Attempt[] {
  const state = globalThis.agentKitInternet;
  if (!state) return [];
  const own = state.attempts.splice(0);
  if (state.report === undefined || !existsSync(state.report)) return own;
  const lines = readFileSync(state.report, "utf8").trim().split("\n");
  rmSync(state.report, { force: true });
  return [...own, ...lines.map((line): unknown => JSON.parse(line)).filter(isAttempt)];
}
/**
 * Where the code tried to go, for a test that is about that: `assert.deepEqual(attempted(), ["api.example.com:443"])`.
 * After that they are forgiven.
 */
export const attempted = (): string[] => takeAttempts().map(({ to }) => to);
