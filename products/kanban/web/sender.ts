import type { Change } from "../src/model.js";
import { api, Refused } from "./api.js";
import { state } from "./state.js";

/** These refusals come after the server has looked whether it did the same request before. */
const LATE = ["conflict", "missing", "invalid"];

/**
 * Sends the changes of one form or click, to the organization in which it was opened. The server does a request
 * only once. So when an answer was lost, that same request has to be sent again before anything else.
 */
export function sender() {
  const { organization } = state;
  let unanswered: Change | undefined;
  return {
    organization,
    /** Nobody knows whether this was done. */
    unanswered: () => unanswered,
    async commit(change: Change) {
      try {
        await api("commit", change, organization);
        unanswered = undefined;
      } catch (err) {
        const { code = "" } = err instanceof Refused ? err : {};
        const isKnown =
          err instanceof Refused && (!unanswered || LATE.includes(code));
        unanswered = isKnown ? undefined : change;
        if (err instanceof Refused) throw err;
        throw Error(
          "No answer came, so this may be saved or not. Save again to find out. It will not be done twice.",
        );
      }
    },
  };
}
export type Sender = ReturnType<typeof sender>;
