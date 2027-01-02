import { setImmediate as turn } from "node:timers/promises";

/** Lets everything run that is ready, and what becomes ready by that, however long it takes on this computer. */
export async function turns(count = 50): Promise<void> {
  for (let done = 0; done < count; done++) await turn();
}
