/** What Studio and the panel do when a cut changes below somebody, or an answer gets lost. It imports nothing. */

/**
 * Where a clip is after somebody else changed its list, or null if nobody can say. A clip has no ID, so the same clip
 * is the one with the same content, as long as there is only one of them.
 */
export function follow(before: readonly object[], after: readonly object[], index: number): number | null {
  const [old, now] = [before, after].map((clips) => clips.map((clip) => JSON.stringify(clip)));
  const clip = old?.[index];
  if (!old || !now || clip === undefined) return null;
  if (old.length === now.length && old.every((same, i) => same === now[i])) return index;
  const isOnlyOne = [old, now].every((clips) => clips.filter((other) => other === clip).length === 1);
  return isOnlyOne ? now.indexOf(clip) : null;
}

/** A key that no other request has. `crypto.randomUUID` is missing on a page without https. */
export const newKey = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

const unanswered = new Map<string, object>();
/**
 * Adds something once, however often somebody presses. `what` says what it is for a person: until an answer says that
 * it was added, pressing again for the same repeats the first request with its key. If that is refused, for example
 * because the cut changed, it was never added, and the request of now follows. It has the same key, to be sure.
 */
export async function addOnce<Answer>(
  what: string,
  input: object,
  send: (input: object) => Promise<Answer>,
): Promise<Answer> {
  const first = unanswered.get(what);
  const request = first ?? { ...input, operationKey: newKey() };
  unanswered.set(what, request);
  let answer: Answer;
  try {
    answer = await send(request);
  } catch (error) {
    const now = { ...request, ...input };
    if (JSON.stringify(now) === JSON.stringify(request)) throw error;
    answer = await send(now);
  }
  unanswered.delete(what);
  return answer;
}
