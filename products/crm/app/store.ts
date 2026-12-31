/** The model of this page, for every part of it. A part reads what it needs, and says what happened with `tell`. */
import { Effect } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { organization } from "./browser.ts";
import { type Outlook, outlook } from "./outlook.ts";
import type { Message, Model } from "./model.ts";
import { start, update } from "./state.ts";
import { work } from "./work.ts";

export const registry = AtomRegistry.make();
export const page = Atom.keepAlive(Atom.make<Model>(start(organization)));

export function tell(message: Message): void {
  const [next, commands] = update(registry.get(page), message);
  registry.set(page, next);
  for (const command of commands)
    Effect.runFork(
      Effect.map(work(command, next), (answer) => answer && tell(answer)),
    );
}

/** Everything that the member sees. */
export const workspace = Atom.make((get) => get(page).loaded?.workspace);
/** The numbers that the start page, the reports and the menu agree on. */
export const numbers = Atom.make((get): Outlook | undefined => {
  const all = get(workspace);
  return all && outlook(all);
});
