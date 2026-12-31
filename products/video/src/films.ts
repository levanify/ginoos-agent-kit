/** What people and agents can do with the MP4 of a cut. */
import { action, int } from "@agent-kit/product/effect";
import { Effect, Schema } from "effect";
import { Actor } from "./actor.ts";
import { Address } from "./address.ts";
import { revision } from "./cut.ts";
import { EncoderBusy, Invalid, RenderFailed, RevisionChanged } from "./errors.ts";
import { frame } from "./media.ts";
import { between, id, opens, picture, target } from "./parts.ts";
import { Renders, type Task } from "./renders.ts";
import { Store } from "./store.ts";
import { duration } from "./timeline.ts";

/** Waits for a film that somebody began. A film of seconds is soon there, and one of minutes is asked for less often. */
const finished = Effect.fnUntraced(function* (task: Task) {
  const renders = yield* Renders;
  let wait = 50;
  while (true) {
    const { status, bytes, problem } = yield* renders.outcome(task);
    if (status === "ready") return bytes ?? 0;
    if (status === "failed") {
      // The cut or the access of the person can have changed meanwhile, and that is the better answer.
      yield* renders.check(task);
      if (problem === null)
        return yield* Effect.die(new Error("The render broke off. The log has the reason"));
      return yield* new RenderFailed({ message: problem });
    }
    yield* Effect.sleep(wait);
    wait = Math.min(500, wait * 1.5);
  }
});

export const filmActions = [
  action({
    name: "render_video",
    path: "/videos/:video/render",
    description:
      "Render a short cut synchronously and return the private MP4 URL. Prefer start_render for longer cuts.",
    scope: "write",
    input: target,
    answer: Schema.Struct({ ...target, url: Schema.String, type: Schema.String, bytes: int }),
    errors: [...opens, RevisionChanged, EncoderBusy, RenderFailed],
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, revision }) {
      const task = yield* (yield* Renders).begin(yield* Actor, video, revision);
      // A server that stops waits for what it was asked, and the film ends only after the server.
      const bytes = yield* Effect.interruptible(finished(task));
      const url = Address.film(yield* Address, video, revision);
      return { video, revision, url, type: "video/mp4", bytes };
    }),
  }),
  action({
    name: "start_render",
    path: "/videos/:video/jobs",
    description:
      "Queue a HyperFrames MP4 render and return immediately. Check render_status before downloading.",
    scope: "write",
    input: target,
    answer: Schema.Struct({ status: Schema.String, revision, job: Schema.String }),
    errors: [...opens, RevisionChanged, EncoderBusy],
    kit: { panel: true, actionVersion: 1, retry: "job" },
    run: Effect.fnUntraced(function* ({ video, revision }) {
      const { job } = yield* (yield* Renders).begin(yield* Actor, video, revision);
      return { status: "rendering", revision, job };
    }),
  }),
  action({
    name: "render_status",
    path: "/videos/:video/status",
    description:
      "Check the current revision's export. For Kit connections, open Studio to download. The API URL requires a direct Video read token.",
    scope: "read",
    input: id,
    answer: Schema.Struct({
      revision,
      job: Schema.NullOr(Schema.String),
      status: Schema.Literals(["unrendered", "rendering", "ready", "failed"]),
      url: Schema.NullOr(Schema.String),
      studio: Schema.String,
    }),
    errors: opens,
    kit: { panel: true },
    run: Effect.fnUntraced(function* ({ video }) {
      const renders = yield* Renders;
      const who = yield* Actor;
      const address = yield* Address;
      const { revision } = yield* (yield* Store).read(who, video);
      const job = yield* renders.last(who, video, revision);
      const isReady = yield* renders.isReady(who, video, revision);
      const isOver = job?.status === "ready" || (job?.status === "failed" && isReady);
      return {
        revision,
        job: job?.job ?? null,
        status: job && !isOver ? job.status : isReady ? "ready" : "unrendered",
        url: isReady ? Address.film(address, video, revision) : null,
        studio: Address.studio(address, video),
      } as const;
    }),
  }),
  action({
    name: "inspect_frame",
    path: "/videos/:video/frame",
    description: "Inspect an actual frame of the current MP4. Time in seconds, before the end.",
    scope: "read",
    method: "POST",
    input: { ...target, at: between(0, 180) },
    answer: Schema.Struct({ ...target, at: Schema.Finite, image: Schema.String }),
    errors: [...opens, Invalid],
    kit: { panel: true },
    run: Effect.fnUntraced(function* ({ video, revision, at }) {
      const who = yield* Actor;
      const film = yield* (yield* Renders).film(who, video, revision);
      if (at >= duration(yield* (yield* Store).past(who, video, revision)))
        return yield* new Invalid({ message: "Pick a time inside the film." });
      return picture({ video, revision, at }, yield* frame(film, at));
    }),
  }),
] as const;
