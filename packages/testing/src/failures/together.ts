/** The failure tests where several ask at once, several servers run, or somebody asks who may not. */
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import type { Ending } from "../ending.ts";
import type { Who } from "../program.ts";
import { started } from "../running.ts";
import { type Act, type Armed, type Place, placesOf, type Statement } from "../tap.ts";
import { until } from "../until.ts";
import type { Answer } from "./answer.ts";
import type { Thing, Tried, World } from "./product.ts";
import {
  type Change,
  changes,
  changesOf,
  databaseFor,
  LONGEST_WORK,
  nameOf,
  newText,
  pause,
  type Reading,
  readsOf,
  Stage,
  said,
  worked,
  worldOf,
} from "./stage.ts";

/** For a server that is never still, because it looks for work all the time. */
const UNLESS_LOCKED = 500;
/** More than enough to take a right away. */
const TAKING = 5000;
const EDGES = /^(BEGIN|START TRANSACTION|COMMIT|ROLLBACK)\b(?! TO\b)/i;
const SERVERS = 8;

/** Holds a statement, does something else meanwhile, and lets it go when that is done or waits itself. */
async function meanwhile<A, B>(
  arm: (act: () => Promise<Act>) => Armed,
  held: () => Promise<A>,
  other: () => Promise<B>,
  enough: () => Promise<unknown>,
) {
  const { promise, resolve } = Promise.withResolvers<Act>();
  const trap = arm(() => promise);
  const first = held();
  await Promise.race([trap.hit, first]);
  const second = other();
  const isDone = await Promise.race([second.then(() => true), enough()]);
  resolve("pass");
  trap.disarm();
  return { first: await first, second: await second, isDone: isDone === true, trap };
}

export async function twoAtOnce(t: Ending, tried: Tried) {
  const stage = await Stage.open(t, tried);
  await stage.learnIdle();
  for (const action of changesOf(tried)) {
    const { name, again = [], behind = again } = action;
    const places = await stage.placesIn(action);
    assert(places.length > 0, `${name} asked the database for nothing, so nothing was tried.`);
    const call = (thing: Thing, text: string) => () =>
      stage.send(name, stage.input(action, thing, text));
    const fits = (answer: Answer, codes: readonly string[], where: string) =>
      assert(answer.ok || codes.includes(answer.code), `${name}, ${where}. ${said(answer)}`);
    const enough = () => Promise.race([pause(100).then(stage.tap.still), pause(UNLESS_LOCKED)]);
    for (const place of places) {
      const during = `while another one waited at ${nameOf(place)}`;
      const thing = await stage.thing(action);
      const text = newText();
      await stage.tap.quiet();
      const arm = (act: () => Promise<Act>) => stage.tap.arm(place, act);
      const twice = await meanwhile(arm, call(thing, text), call(thing, text), enough);
      for (const answer of [twice.first, twice.second])
        fits(answer, again, `the same change ${during}`);
      const count = await stage.count(action, thing, text, { when: `the same change ${during}` });
      assert.equal(count, 1, `${name}: the same change ${during} happened ${count} times.`);

      const both = await stage.thing(action);
      const texts = [newText(), newText()] as const;
      const [one, two] = texts.map((each) => stage.input(action, both, each));
      // Nothing in it says which change it is, so there are no two different ones.
      if (isDeepStrictEqual(one, two)) continue;
      await stage.tap.quiet();
      const { first, second } = await meanwhile(
        arm,
        call(both, texts[0]),
        call(both, texts[1]),
        enough,
      );
      assert(
        first.ok || second.ok,
        `${name}: of two changes ${during}, none worked. ${said(first)}`,
      );
      for (const [at, answer] of [first, second].entries()) {
        fits(answer, behind, `another change ${during}`);
        const when = `one of two changes ${during}`;
        const count = await stage.count(action, both, texts[at] ?? "", { has: answer.ok, when });
        assert.equal(
          count,
          answer.ok ? 1 : 0,
          `${name}: of two changes ${during}, number ${at + 1} ${answer.ok ? "worked" : "was refused"}, and it happened ${count} times.`,
        );
      }
    }
  }
}

export async function refuse(t: Ending, tried: Tried) {
  const stage = await Stage.open(t, tried);
  await stage.learnIdle();
  const { callers } = stage;
  const all = changesOf(tried);
  const rights = Object.entries(callers.without);
  assert(rights.length > 0, "Name each right in `without`, and who lacks only that one.");

  const isRefused = (name: string, who: string, answer: Answer) => {
    assert(!answer.ok, `${name} works for ${who}. ${said(answer)}`);
    assert(
      !answer.isBroken && !/^invalid/.test(answer.code),
      `${name} has to be refused to ${who} because of their rights. ${said(answer)}`,
    );
  };
  /** What each action needs, by trying who lacks it. */
  const needs = new Map<string, string[]>();
  for (const action of [...readsOf(tried), ...all]) {
    const { name } = action;
    /** With something of its own for each of them, so that what one did is not taken for another. */
    const as = async (who: Who) => {
      const thing = await stage.thing(action);
      const text = newText();
      const input = stage.input(action, await stage.seenBy(who, thing), text);
      const answer = await stage.send(name, input, who);
      if (changes(action) && (!answer.ok || who === callers.elsewhere)) {
        const count = await stage.count(action, thing, text, { has: false });
        assert.equal(count, 0, `${name} was done for somebody who may not. ${said(answer)}`);
      }
      return answer;
    };

    isRefused(name, "somebody who is not signed in", await as({}));
    isRefused(name, "somebody without any right", await as(callers.nobody));
    const needed: string[] = [];
    for (const [right, who] of rights) {
      const answer = await as(who);
      if (answer.ok) continue;
      isRefused(name, `somebody without the right ${right}`, answer);
      needed.push(right);
    }
    assert(
      needed.length > 0,
      `${name} works without any single one of ${rights.map(([each]) => each).join(", ")}.`,
    );
    needs.set(name, needed);
    const stranger = await as(callers.elsewhere);
    if (action.on && !action.apart)
      isRefused(name, "somebody of another organization, with our IDs", stranger);
    else assert(!stranger.isBroken, `${name}, in another organization. ${said(stranger)}`);
    worked(name, await stage.send(name, stage.input(action, await stage.thing(action), newText())));
  }
  const forReading = new Set(readsOf(tried).flatMap(({ name }) => needs.get(name) ?? []));
  if (rights.length > 1)
    for (const { name } of all)
      assert(
        needs.get(name)?.some((right) => !forReading.has(right)),
        `${name} changes something, and needs no other right than reading.`,
      );
  await loses(tried, stage, [...readsOf(tried), ...all]);
}
interface Ready {
  readonly thing: Thing;
  readonly text: string;
  readonly call: () => Promise<Answer>;
}
/**
 * Where an action waits for others in real life: at its first statement, and where the transaction begins that saves. A
 * right that is gone by then may not count any more. With `asksOnce` also where a read ends, because its first statement can
 * come before the question.
 */
function waitsIn(statements: readonly Statement[], asksOnce: boolean): Place[] {
  const places = placesOf(statements);
  const saves = statements.findIndex(({ rows }) => rows > 0);
  const edge = statements.slice(0, saves + 1).findLastIndex(({ text }) => EDGES.test(text));
  // What is not in a transaction is one of its own.
  const begins = /^(COMMIT|ROLLBACK)/i.test(statements[edge]?.text ?? "COMMIT") ? saves : edge;
  const last = asksOnce ? places.length - 1 : 0;
  const at = new Set([0, saves < 0 ? last : begins]);
  return [...at].flatMap((index) => places[index] ?? []);
}
/** Each action waits at these places. Meanwhile the right is taken away. */
async function loses(tried: Tried, stage: Stage, actions: readonly (Reading | Change)[]) {
  const { losing } = tried;
  if (typeof losing === "string") return;
  for (const action of actions) {
    if (action.keeps) continue;
    const { name } = action;
    const ready = async (): Promise<Ready> => {
      const thing = await stage.thing(action);
      await losing.give?.(stage.world, thing);
      const text = newText();
      const { losing: who } = stage.callers;
      const input = stage.input(action, await stage.seenBy(who, thing), text);
      return { thing, text, call: () => stage.send(name, input, who) };
    };
    const usual = await ready();
    const { answer, statements } = await stage.tap.watch(usual.call);
    worked(`${name}, as \`losing\`,`, answer);
    const isGone = async (late: Answer, { thing, text }: Ready, when: string) => {
      assert(
        !late.ok && !late.isBroken,
        `${name} works for somebody who lost the right ${when}. ${said(late)}`,
      );
      if (changes(action))
        assert.equal(
          await stage.count(action, thing, text, { has: false }),
          0,
          `${name} was refused, and it happened.`,
        );
    };
    /** It was refused until the other service had been asked, and is answered from there on. */
    let isIn = false;
    const isLetIn = async (first: Answer, ready: Ready, when: string, isLast: boolean) => {
      if (!first.ok && !isIn && !isLast) return isGone(first, ready, when);
      assert(
        first.ok,
        `${name} was let in before the right ended ${when}, and has to be answered. ${said(first)}`,
      );
      isIn = true;
      // What is `apart` is about what whoever asked has themselves, and `happened` looks at what somebody else has.
      if (changes(action) && !action.apart)
        assert.equal(await stage.count(action, ready.thing, ready.text, { when }), 1);
    };
    const places = waitsIn(statements, losing.underWay !== undefined);
    assert(
      losing.underWay || places.length > 0,
      `${name} asked the database for nothing. Say in \`keeps\` why that is right.`,
    );
    const taking = async (place: Place, from: World) => {
      const late = await ready();
      await stage.tap.quiet();
      const { first, isDone } = await meanwhile(
        (act) => stage.tap.arm(place, act),
        late.call,
        async () => {
          await losing.take(from, late.thing);
        },
        () => pause(TAKING),
      );
      await losing.restore?.(stage.world);
      return { late, first, isDone };
    };
    let isTried = places.length === 0;
    for (const [at, place] of places.entries()) {
      let { late, first, isDone } = await taking(place, stage.world);
      // In this server the one waits for the other. Another server does not know of that.
      if (!isDone) ({ late, first, isDone } = await taking(place, await stage.neighbour()));
      const when = `while it waited at ${nameOf(place)}`;
      // The database kept them in order, so the right ended after the change.
      if (!isDone && first.ok) continue;
      isTried = true;
      if (losing.underWay) await isLetIn(first, late, when, at === places.length - 1);
      else await isGone(first, late, when);
    }
    assert(isTried, `The right to ${name} could never be taken away while it waited.`);
    if (losing.underWay) {
      const next = await ready();
      await losing.take(stage.world, next.thing);
      const answer = await next.call();
      await losing.restore?.(stage.world);
      await isGone(answer, next, "before it was asked");
    }
  }
}

export async function manyServers(t: Ending, tried: Tried) {
  const { released, program: file, env = {} } = tried;
  const before = [() => Promise.resolve(), ...(typeof released === "string" ? [] : [released])];
  for (const fill of before) {
    const database = await databaseFor(t, tried);
    await fill(database);
    const all = await Promise.all(
      Array.from({ length: SERVERS }, () => started(t, { file, env, database })),
    );
    const [first] = all;
    const worlds = all.map((running) => worldOf(tried, running));
    // All of them work on what the first one sees.
    for (const action of changesOf(tried)) {
      const { on, input, happened, name } = action;
      const done = await Promise.all(
        worlds.map(async (world) => {
          const thing = on ? await on(world) : {};
          const text = newText();
          await world.call(name, input(thing, text));
          return { thing, text };
        }),
      );
      const world = first && worldOf(tried, first);
      assert(world);
      for (const { thing, text } of done)
        await until(async () => (await happened(world, thing, text)) === 1, {
          what: `${name} of one server is seen by another`,
        });
    }
    for (const running of all) running.stop();
    for (const { ended, output } of all) assert.equal(await ended, 0, output());
  }
}

export async function badNeighbour(t: Ending, tried: Tried) {
  const { queue, longestWork = LONGEST_WORK } = tried;
  if (typeof queue === "string") return;
  const { world } = await Stage.open(t, tried);
  await queue.put(world, "unreadable", newText());
  await queue.put(world, "silent", newText());
  const good = Array.from({ length: 10 }, newText);
  for (const text of good) await queue.put(world, "good", text);
  for (const text of good)
    await until(() => queue.isDone(world, text), {
      ...{ within: longestWork, what: "what came after the bad ones is done" },
    });
}
