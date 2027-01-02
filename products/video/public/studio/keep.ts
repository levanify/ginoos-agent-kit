/** What Studio and the panel do when a cut changes below somebody, or an answer gets lost. It imports nothing. */

/**
 * Where a clip is after somebody else changed its list, or null if nobody can say. A clip has no ID, so the same clip
 * is the one with the same content, as long as there is only one of them.
 */
export function follow(
  before: readonly object[],
  after: readonly object[],
  index: number,
): number | null {
  const [old, now] = [before, after].map((clips) => clips.map((clip) => JSON.stringify(clip)));
  const clip = old?.[index];
  if (!old || !now || clip === undefined) return null;
  if (old.length === now.length && old.every((same, i) => same === now[i])) return index;
  const isOnlyOne = [old, now].every(
    (clips) => clips.filter((other) => other === clip).length === 1,
  );
  return isOnlyOne ? now.indexOf(clip) : null;
}

/** A key that no other request has. `crypto.randomUUID` is missing on a page without https. */
export const newKey = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

const unanswered = new Map<string, object>();
/**
 * Adds something to a film or an organization once, however often somebody presses. Until an answer says that it was
 * added, pressing again with the same content repeats the first request with its key. The revision is no content: if
 * the repeat is refused because the cut changed, it was never added, and follows for the revision of now. It has the
 * same key, to be sure.
 */
export async function addOnce<Answer>(
  to: string,
  input: { revision?: number; [content: string]: unknown },
  send: (input: object) => Promise<Answer>,
): Promise<Answer> {
  const { revision: _, ...content } = input;
  const what = JSON.stringify([to, content]);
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
