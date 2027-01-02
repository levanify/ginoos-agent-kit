import { cleanEnvironment } from "./environment.ts";
import { blockInternet, CHILD, collect, HOSTS, takeAttempts } from "./internet.ts";

/** The hooks of the runner: those of Vitest, or `{ afterEach, afterAll: after }` of `node:test`. */
export interface Hooks {
  afterEach(check: () => void): unknown;
  afterAll(check: () => void): unknown;
}
export interface Surroundings {
  /** Settings of this computer that the tests need, by name. Name those that only tests know. */
  readonly keep?: readonly string[];
  /** Hosts that are part of the test, such as another container. This computer always is, and TEST_DATABASE_URL. */
  readonly allow?: readonly string[];
}

const LOAD = `--import=${CHILD.href}`;

function check() {
  const attempts = takeAttempts();
  const [first] = attempts;
  if (!first) return;
  const where = new Error("The first attempt");
  where.stack = first.stack;
  throw new Error(
    `This tried to reach ${[...new Set(attempts.map(({ to }) => to))].join(", ")}. Tests have no internet, also if the code goes on without an answer. Let it ask a server of the test, such as \`listening\` or \`misbehaving\`. If the test is about the attempt, look at \`attempted()\`.`,
    { cause: where },
  );
}

/**
 * Every test of this file, and every Node program that it starts with this `process.env`, has no internet and no
 * settings of this computer. Whoever tries to reach something fails the test, even if the code hides the error.
 */
export function guard(hooks: Hooks, { keep = [], allow = [] }: Surroundings = {}): void {
  cleanEnvironment(keep);
  // `@miso-agent-stack/database` looks there, because code that ships reads no settings.
  Reflect.set(globalThis, Symbol.for("agent-kit.test-copies"), process.env.AGENT_KIT_TEST_COPIES);
  const database = process.env.TEST_DATABASE_URL;
  const host = database && new URL(database).hostname.replace(/^\[|\]$/g, "");
  const hosts = [...allow, ...(host ? [host] : [])];
  if (hosts.length) process.env[HOSTS] = hosts.join(",");
  const state = blockInternet(hosts);
  collect(state);
  const options = process.env.NODE_OPTIONS ?? "";
  if (!options.includes(LOAD)) process.env.NODE_OPTIONS = `${options} ${LOAD}`.trim();
  hooks.afterEach(check);
  hooks.afterAll(check);
}
