/** The failure tests of one server that does one thing at a time: reading, going away, being killed, a lost answer. */
import assert from "node:assert/strict";
import type { Ending } from "../ending.ts";
import { type Act, type Place, placesOf } from "../tap.ts";
import type { Tried } from "./product.ts";
import {
  type Change,
  caught,
  changesOf,
  nameOf,
  newText,
  pause,
  type Reading,
  readsOf,
  Stage,
  said,
  worked,
} from "./stage.ts";

/** How many more things there are when it is counted again. */
const MORE = 5;

/** What an action asked the database for. In no order, because what it asks at once comes as it likes. */
const listed = (places: readonly Place[]) => places.map(nameOf).sort().join("\n") || "nothing";

export async function coldRead(t: Ending, tried: Tried) {
  const stage = await Stage.open(t, tried);
  const reads = readsOf(tried);
  const look = async (action: Reading, thing: Parameters<Stage["input"]>[1]) => {
    const { answer, statements } = await stage.tap.watch(() =>
      stage.send(action.name, stage.input(action, thing, "")),
    );
    worked(action.name, answer);
    const written = statements.filter(({ rows, text }) => rows > 0 && !/^SELECT\b/i.test(text));
    if (!action.saves)
      assert.deepEqual(
        written.map(({ text }) => text),
        [],
        `${action.name} only reads, and it wrote.`,
      );
    return placesOf(statements);
  };
  const things = new Map<string, Parameters<Stage["input"]>[1]>();
  for (const action of reads) things.set(action.name, await stage.thing(action));
  await stop(stage);
  for (const action of reads) {
    // Each of them is the first that this server is asked.
    await stage.restart();
    await stage.learnIdle();
    const processes = stage.running.left().length;
    const thing = things.get(action.name) ?? {};
    const cold = await look(action, thing);
    if (!action.starts)
      assert.equal(stage.running.left().length, processes, `${action.name} started a program.`);
    const warm = await look(action, thing);
    if (!action.remembers)
      assert.equal(
        listed(cold),
        listed(warm),
        `${action.name} asks the database for other things the first time.`,
      );
    for (let at = 0; at < MORE; at += 1) await stage.thing(moreOf(action, tried));
    let full = await look(action, thing);
    // What the server still had to do for the others can look like a part of this one. Once more, that is over.
    if (full.length !== warm.length) full = await look(action, thing);
    assert.equal(
      full.length,
      warm.length,
      `${action.name} needs more statements when there is more:\n${listed(full)}`,
    );
    await stop(stage);
  }
}
/** A list has nothing of its own to make, so it gets what the other actions read. */
const moreOf = (action: Reading, tried: Tried): Reading =>
  action.on ? action : (readsOf(tried).find(({ on }) => on) ?? action);
async function stop({ running }: Stage) {
  running.stop();
  await running.ended;
}

/** Calls each change once for each place, with something of its own. */
async function atEach(
  tried: Tried,
  stage: Stage,
  places: (action: Change) => Promise<readonly Place[]>,
  /** False if the action did not come to this place. */
  round: (action: Change, place: Place) => Promise<boolean>,
) {
  await stage.learnIdle();
  for (const action of changesOf(tried)) {
    const all = await places(action);
    assert(all.length > 0, `${action.name} asked the database for nothing, so nothing was tried.`);
    let reached = 0;
    for (const place of all) {
      if (await round(action, place)) {
        reached += 1;
        continue;
      }
      // What the server still had to do after the call before can look like a part of this one. Once more, that is over.
      const isSame = ({ text, nth }: Place) => text === place.text && nth === place.nth;
      assert(
        !(await places(action)).some(isSame),
        `${action.name} did not come to ${nameOf(place)} this time.`,
      );
    }
    assert(reached > 0, `${action.name} came to none of its places again, so nothing was tried.`);
  }
}

export async function interrupt(t: Ending, tried: Tried) {
  const stage = await Stage.open(t, tried);
  await atEach(tried, stage, stage.placesIn.bind(stage), async (action, place) => {
    const thing = await stage.thing(action);
    const text = newText();
    await stage.tap.quiet();
    const { promise: released, resolve: release } = Promise.withResolvers<Act>();
    const trap = stage.tap.arm(place, () => released);
    const away = new AbortController();
    const call = stage
      .send(action.name, stage.input(action, thing, text), undefined, away.signal)
      .catch(() => undefined);
    const isReached = await caught(trap, call);
    away.abort();
    await call;
    if (!isReached) return false;
    // The server hears of it while the statement is on its way.
    await pause(50);
    release("pass");
    await stage.tap.quiet();
    await stage.again(action, thing, text, `left at ${nameOf(place)}`);
    return true;
  });
}

export async function notSaved(t: Ending, tried: Tried) {
  const stage = await Stage.open(t, tried);
  const writes = async (action: Change) =>
    (await stage.placesIn(action)).filter(({ writes }) => writes);
  await atEach(tried, stage, writes, async (action, place) => {
    for (const act of ["before", "after"] as const) {
      const thing = await stage.thing(action);
      const text = newText();
      const where = `${nameOf(place)} ${act === "before" ? "did not arrive" : "was done and its answer lost"}`;
      await stage.tap.quiet();
      const trap = stage.tap.arm(place, () => act);
      const call = stage.send(action.name, stage.input(action, thing, text));
      const isReached = await caught(trap, call);
      const answer = await call;
      if (!isReached) return false;
      const count = await stage.count(action, thing, text, { has: answer.ok, when: where });
      assert(
        answer.ok || count === 0 || answer.isUnsure,
        `${action.name}: ${where}. It was saved, and the answer does not say that this is possible. ${said(answer)}`,
      );
      assert(count <= 1, `${action.name}: ${where}. It happened ${count} times.`);
      await stage.again(action, thing, text, where);
    }
    return true;
  });
}

export async function crash(t: Ending, tried: Tried) {
  const stage = await Stage.open(t, tried);
  await stage.learnIdle();
  const isOurs = (texts: readonly string[]) => texts.some((text) => !stage.tap.isIdle(text));
  for (const action of changesOf(tried)) {
    let saves = 0;
    // What a server saves only the first time, such as who used an action, does not come again below.
    const usual = stage.input(action, await stage.thing(action), newText());
    worked(action.name, await stage.send(action.name, usual));
    const first = { thing: await stage.thing(action), text: newText() };
    await stage.tap.quiet();
    stage.tap.saved = (texts) => {
      if (isOurs(texts)) saves += 1;
      return true;
    };
    const input = stage.input(action, first.thing, first.text);
    worked(action.name, await stage.send(action.name, input));
    // Looking whether it happened can save something too, which is no part of it.
    await stage.tap.quiet();
    stage.tap.saved = undefined;
    await stage.count(action, first.thing, first.text);
    assert(saves > 0, `${action.name} saved nothing, so nothing was tried.`);
    for (let at = 1; at <= saves; at += 1) {
      const thing = await stage.thing(action);
      const text = newText();
      await stage.tap.quiet();
      let left = at;
      const { running } = stage;
      stage.tap.saved = (texts) => {
        if (isOurs(texts)) left -= 1;
        if (left > 0) return true;
        running.kill();
        return false;
      };
      await stage.send(action.name, stage.input(action, thing, text)).catch(() => undefined);
      const isDead = await Promise.race([running.ended.then(() => true), pause(20_000)]);
      stage.tap.saved = undefined;
      assert(isDead, `${action.name} did not come to its save number ${at} this time.`);
      await stage.restart();
      await stage.again(action, thing, text, `killed after save number ${at}`);
    }
  }
}
