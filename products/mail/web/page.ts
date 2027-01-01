// The one value of the page, for every component. An event changes it, and starts what follows from that.
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Effect } from "effect";
import * as Atom from "effect/reactivity/Atom";
import { run } from "./run.ts";
import { begin, type Event, type Model, update } from "./state.ts";

const model = Atom.keepAlive(Atom.make<Model>(begin(location.search)));
const events: Atom.Writable<null, Event> = Atom.writable(
  () => null,
  (page, event) => {
    const [next, ...commands] = update(page.get(model), event);
    page.set(model, next);
    // Each runs beside the others and ends with the event that says how it went. They are no `Atom.fn`, because of
    // two that are written at once it runs only the last.
    for (const command of commands)
      Effect.runFork(
        Effect.map(run(command), (told) => {
          if (told) page.set(events, told);
        }),
      );
  },
);
export const useModel = () => useAtomValue(model);
export const useSend = () => useAtomSet(events);
