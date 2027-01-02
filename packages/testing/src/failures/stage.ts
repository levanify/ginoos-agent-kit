/** One test program on one database, and what each of the failure tests does with them. */
import assert from "node:assert/strict";
import pg from "pg";
import { atEnd, type Ending } from "../ending.ts";
import type { Who } from "../program.ts";
import { type Running, started } from "../running.ts";
import { type Armed, type Place, placesOf, type Tap, tapped } from "../tap.ts";
import { until } from "../until.ts";
import { type Answer, asked, httpRequest, mcpRequest } from "./answer.ts";
import type { Changes, Example, Input, Reads, Thing, Tried, World } from "./product.ts";

export const LONGEST_WORK = 60_000;
/** How long after an answer the work in the background begins, in milliseconds. */
const LATEST = 3000;
/** How long a server is watched that nobody asks anything. Loops that look for work come round in this time. */
const IDLE = 1500;
/** With jobs of `@agent-kit/database`. They look for dead ones every five seconds. */
const IDLE_WITH_JOBS = 6000;

export const pause = (milliseconds: number) =>
  new Promise<void>((done) => {
    setTimeout(done, milliseconds);
  });
let made = 0;
/** What a person writes, and the ID of a change. Another one each time, and found again wherever it stands. */
export const newText = () => {
  made += 1;
  return `mark${made}x${crypto.randomUUID().slice(0, 8)}`;
};

export interface Change extends Changes {
  readonly name: string;
}
export interface Reading extends Reads {
  readonly name: string;
}
const isChange = (example: Example): example is Changes =>
  typeof example !== "string" && "happened" in example;
export const changes = (action: Reading | Change): action is Change => "happened" in action;
export const changesOf = ({ actions }: Tried): Change[] =>
  Object.entries(actions).flatMap(([name, example]) =>
    isChange(example) ? [{ ...example, name }] : [],
  );
export const readsOf = ({ actions }: Tried): Reading[] =>
  Object.entries(actions).flatMap(([name, example]) =>
    typeof example === "string" || isChange(example) ? [] : [{ ...example, name }],
  );

export class Stage {
  readonly #t: Ending;
  readonly #tried: Tried;
  readonly #url: string;
  readonly tap: Tap;
  running: Running;
  #knowsIdle = false;
  #neighbour: Promise<World> | undefined;
  private constructor(t: Ending, tried: Tried, url: string, tap: Tap, running: Running) {
    this.#t = t;
    this.#url = url;
    this.#tried = tried;
    this.tap = tap;
    this.running = running;
  }
  static async open(t: Ending, tried: Tried, { env = {} as Record<string, string> } = {}) {
    const url = await databaseFor(t, tried);
    const tap = await tapped(t, url, () => jobsEnd(url, tried.longestWork));
    const running = await started(t, {
      ...{ file: tried.program, database: tap.url, env: { ...tried.env, ...env } },
    });
    const stage = new Stage(t, tried, url, tap, running);
    await tried.firstUse?.by(stage.world);
    return stage;
  }
  /** The thing as this caller has to send it. */
  async seenBy(who: Who, thing: Thing): Promise<Thing> {
    return (await this.#tried.asSeenBy?.(this.world, thing, who)) ?? thing;
  }
  /** From now on, what the server does by itself is left out of what an action does. */
  async learnIdle() {
    // It is still known after a restart.
    const isLong = !this.#knowsIdle && (await hasJobs(this.#url));
    const comesRound = (!this.#knowsIdle && this.#tried.comesRound) || IDLE;
    await this.tap.learnIdle(isLong ? IDLE_WITH_JOBS : comesRound);
    this.#knowsIdle = true;
  }
  /** Starts the program once more on the same database. */
  async restart() {
    const { program: file, env = {} } = this.#tried;
    this.running = await started(this.#t, { file, env, database: this.tap.url });
  }

  /** Another server on the same database, as when two of them run. Its statements are not held. */
  neighbour(): Promise<World> {
    const { program: file, env = {} } = this.#tried;
    this.#neighbour ??= started(this.#t, { file, env, database: this.#url }).then((running) =>
      worldOf(this.#tried, running),
    );
    return this.#neighbour;
  }

  get world(): World {
    return worldOf(this.#tried, this.running);
  }
  get callers() {
    return this.running.about.callers;
  }
  thing = async ({ on }: Pick<Reads, "on">): Promise<Thing> => (on ? on(this.world) : {});
  input = (action: Reading | Change, thing: Thing, text: string): Input =>
    action.input ? action.input(thing, text) : thing;
  send = (name: string, input: Input, as?: Who, signal?: AbortSignal) =>
    sent(this.#tried, this.running, name, input, as, signal);

  /** The statements of one call, with a thing of its own. */
  async placesIn(action: Reading | Change): Promise<ReturnType<typeof placesOf>> {
    const thing = await this.thing(action);
    const text = newText();
    const { answer, statements } = await this.tap.watch(() =>
      this.send(action.name, this.input(action, thing, text)),
    );
    worked(action.name, answer);
    return placesOf(statements);
  }
  /**
   * How often it happened, when all work that was left behind is done. With `has`, it waits for the first time, because
   * that has to come, and `when` says after what.
   */
  async count(
    { name, happened }: Change,
    thing: Thing,
    text: string,
    { has = true, when = "" } = {},
  ) {
    const look = () => happened(this.world, thing, text);
    if (has)
      await until(async () => (await look()) >= 1, {
        ...{
          within: this.#longest,
          what: `${name} is done${when && `, ${when}`}. ${this.#story()}`,
        },
      });
    await this.tap.quiet();
    return look();
  }
  /** The same change once more: it gets the first answer, or hears in the words of the product that it was done. */
  async again(action: Change, thing: Thing, text: string, when: string) {
    const { name, again = [] } = action;
    const answer = await this.send(name, this.input(action, thing, text));
    assert(
      answer.ok || again.includes(answer.code),
      `${name}, ${when}: the same call afterwards was refused with ${answer.code}. ${said(answer)}\n${this.#story()}`,
    );
    const count = await this.count(action, thing, text, { when });
    assert.equal(count, 1, `${name}, ${when}, and then called again: it happened ${count} times.`);
  }
  get #longest() {
    return this.#tried.longestWork ?? LONGEST_WORK;
  }
  #story() {
    return `The log of the server:\n${this.running.output().slice(-2000)}`;
  }
}

/**
 * Whether the statement came that a trap waits for. Work in the background can come to it a while after the answer, and
 * then it is not too late.
 */
export async function caught(trap: Armed, call: Promise<unknown>): Promise<boolean> {
  await Promise.race([trap.hit, call.then(() => pause(LATEST))]);
  trap.disarm();
  return trap.isHit();
}
async function asking<A>(url: string, work: (client: pg.Client) => Promise<A>): Promise<A> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}
/** Whether there is the table of the jobs of `@agent-kit/database`. */
async function jobsIn(client: pg.Client): Promise<boolean> {
  const { rows } = await client.query("SELECT to_regclass('agent_jobs') IS NOT NULL AS is");
  return rows[0]?.is === true;
}
const hasJobs = (url: string) => asking(url, jobsIn);
/** The jobs that there are have to end, and well. */
const jobsEnd = (url: string, longest = LONGEST_WORK) =>
  asking(url, async (client) => {
    if (!(await jobsIn(client))) return;
    const left = async () => {
      const open = `SELECT count(*)::int AS n FROM agent_jobs WHERE state NOT IN ('completed', 'failed')`;
      return (await client.query(open)).rows[0]?.n === 0;
    };
    await until(left, { within: longest, what: "every job ends" });
    const dead = await client.query(
      "SELECT queue_name AS job FROM agent_jobs WHERE state = 'failed'",
    );
    assert.deepEqual(dead.rows, [], "These jobs gave up.");
  });
/** A new database on the server of the tests. */
export async function databaseFor(t: Ending, { database }: Tried): Promise<string> {
  const { url, remove } = await database();
  if (!/^postgres(ql)?:/.test(url))
    throw new Error(
      "The failure tests need a real Postgres, because the built-in one has one connection and hides what they look for. Set TEST_DATABASE_URL, such as postgres://postgres:test@127.0.0.1:5432/postgres.",
    );
  atEnd(t, remove);
  return url;
}

function sent(
  { actions, mcp = "/mcp" }: Tried,
  { about: { origin, callers } }: Running,
  name: string,
  input: Input,
  as: Who = callers.able,
  signal?: AbortSignal,
): Promise<Answer> {
  const example = actions[name];
  const route = typeof example === "object" ? example.at : undefined;
  const request = route
    ? httpRequest(origin, route, input)
    : mcpRequest(origin + mcp, "tools/call", { name, arguments: input });
  return asked(request, as, signal);
}
export function worldOf(tried: Tried, running: Running): World {
  const { origin, callers, more = {} } = running.about;
  const ask: World["ask"] = (name, input, as) => sent(tried, running, name, input, as);
  return {
    ...{ origin, callers, more, ask, tell: running.tell },
    async call(name, input, as) {
      const answer = await ask(name, input, as);
      worked(name, answer);
      return answer.data;
    },
  };
}
export const said = ({ status, text }: Answer) => `It said ${status} ${text.slice(0, 500)}`;
export function worked(name: string, answer: Answer) {
  assert(answer.ok, `${name} has to work here, and did not. ${said(answer)}`);
}
export const nameOf = ({ text, nth }: Place) =>
  `\`${text.replace(/\s+/g, " ").slice(0, 80)}\`${nth > 1 ? ` (number ${nth})` : ""}`;
