/** A store that never answers would leave its turn running, and its conversation blocked, for ever. */
import { Effect } from "effect";
import { PartFailed } from "./errors.ts";
import type { Store } from "./parts.ts";

/** Longer than the server lets one statement take, so that the database's own answer comes first. */
const LONGEST = "1 minute";

const inTime = <A>(work: Effect.Effect<A, PartFailed>): Effect.Effect<A, PartFailed> =>
  Effect.timeout(work, LONGEST).pipe(
    Effect.catchTag("TimeoutError", (cause) => new PartFailed({ part: "store", cause })),
  );

/** The same store, where each call fails that gets no answer. What was asked may have been done all the same. */
export const answering = (store: Store["Service"]): Store["Service"] => ({
  createConversation: (...input) => inTime(store.createConversation(...input)),
  getConversation: (...input) => inTime(store.getConversation(...input)),
  updateConversation: (...input) => inTime(store.updateConversation(...input)),
  deleteConversation: (...input) => inTime(store.deleteConversation(...input)),
  listConversations: (...input) => inTime(store.listConversations(...input)),
  append: (...input) => inTime(store.append(...input)),
  readLog: (...input) => inTime(store.readLog(...input)),
  putImage: (...input) => inTime(store.putImage(...input)),
  getImage: (...input) => inTime(store.getImage(...input)),
  getBinding: (...input) => inTime(store.getBinding(...input)),
  setBinding: (...input) => inTime(store.setBinding(...input)),
  unfinishedTurns: inTime(store.unfinishedTurns),
});
