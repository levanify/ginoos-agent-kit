import { Layer } from "effect";
import { automationLayer } from "./automation.ts";
import { changeHooksLayer } from "./change-hooks.ts";
import { connectionsLayer } from "./connections.ts";
import { countsLayer } from "./counts.ts";
import { type Mail, mailerLayer } from "./mail.ts";
import { postLayer } from "./post.ts";
import { runnerLayer } from "./runner.ts";
import { runsLayer } from "./runs.ts";
import { schedulesLayer } from "./schedules.ts";
import { scriptsLayer } from "./scripts.ts";
import { sendsLayer } from "./sends.ts";
import { webhooksLayer } from "./webhooks.ts";

/** Workflows, with what they send, and the programs that hear of changes. It builds on the core. */
export const workLayer = ({
  sendTo,
  mail,
}: {
  readonly sendTo: readonly string[];
  readonly mail?: Mail | undefined;
}) =>
  automationLayer.pipe(
    Layer.provide(runnerLayer),
    Layer.provide(Layer.mergeAll(sendsLayer, changeHooksLayer)),
    Layer.provide(
      Layer.mergeAll(
        ...[connectionsLayer, countsLayer, mailerLayer(mail), postLayer(sendTo)],
        ...[runsLayer, schedulesLayer, scriptsLayer, webhooksLayer],
      ),
    ),
  );
