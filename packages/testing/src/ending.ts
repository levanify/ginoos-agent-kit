/** What a test opened is closed at its end, with Node's own test runner and with Vitest. */

/** The `t` of `test("…", async (t) => …)`, in both. */
export type Ending = NodeEnding | VitestEnding;
interface NodeEnding {
  after(work: () => unknown): unknown;
}
interface VitestEnding {
  onTestFinished(work: () => unknown): unknown;
}

const open = new WeakMap<Ending, (() => unknown)[]>();
/** The last one first, because what was opened later uses what was there before. Node has the other order. */
export function atEnd(t: Ending, work: () => unknown): void {
  const all = open.get(t);
  if (all) {
    all.push(work);
    return;
  }
  const mine = [work];
  open.set(t, mine);
  const close = async () => {
    open.delete(t);
    const errors: unknown[] = [];
    for (const each of mine.toReversed())
      try {
        await each();
      } catch (error) {
        // The others have to close all the same.
        errors.push(error);
      }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, errors.map(String).join("\n"));
  };
  if ("after" in t) t.after(close);
  else t.onTestFinished(close);
}
