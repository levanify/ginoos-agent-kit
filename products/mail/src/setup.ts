import { Context, Layer } from "effect";
import type { Facts } from "./facts.ts";

/** What the settings say of this server. */
export class Setup extends Context.Service<Setup, Facts>()("agent-mail/Setup") {
  static readonly layer = (facts: Facts) => Layer.succeed(Setup, facts);
}
