import type { Outcome, Recorder } from "@agent-access/client";
import type { Result } from "./action.ts";
import { Refusal, videoId } from "./engine.ts";
import type { Actor } from "./store.ts";

const failure = (error: unknown): Outcome => {
  // Every write is one transaction, so a failure changed nothing.
  if (!(error instanceof Refusal) || error.status >= 500) return "failed";
  return error.status === 403 ? "denied" : "refused";
};

/**
 * Everything that people and agents do passes here. Agent Access hears once of each thing that an agent did,
 * however it ended: its name and the ID of the project, and never anything that somebody wrote.
 */
export function reporter({ record }: Pick<Recorder, "record">) {
  return async function reported<T extends Result | Response>(
    actor: Actor,
    action: string,
    video: unknown,
    work: () => T | Promise<T>,
  ): Promise<T> {
    const { agent, trace } = actor;
    if (!agent) return work();
    const start = performance.now();
    const say = (outcome: Outcome, item: unknown) =>
      record(
        { ...actor, agent },
        { action, outcome, trace, item: videoId.safeParse(item).data, ms: performance.now() - start },
      );
    try {
      const answer = await work();
      if (answer instanceof Response) say(answer.ok ? "ok" : "refused", video);
      else say("ok", video ?? ("id" in answer.data ? answer.data.id : undefined));
      return answer;
    } catch (error) {
      say(failure(error), video);
      throw error;
    }
  };
}
export type Reported = ReturnType<typeof reporter>;
