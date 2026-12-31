/** Holds the model. Everything that happens on the page is a message, and `update` says what follows. */
import { type Command, initial, type Message, type Model } from "./model.ts";
import { update } from "./update.ts";

let model = initial;
let react = (_before: Model, _commands: readonly Command[]) => {};

export const now = () => model;
export function dispatch(message: Message) {
  const before = model;
  const [next, commands] = update(model, message);
  model = next;
  react(before, commands);
}
/** What draws the page and does what `update` asks for. */
export function onChange(listener: typeof react) {
  react = listener;
}

let last = 0;
/** For a dialog or something that is saved. */
export const newId = () => ++last;
export const failureOf = (error: unknown) => ({
  message: error instanceof Error ? error.message : String(error),
  ...(error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" && { code: error.code }),
});
export const warn = (error: unknown) =>
  dispatch({ type: "failed", error: failureOf(error) });
