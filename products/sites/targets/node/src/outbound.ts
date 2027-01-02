/** Requests to addresses that users give, from a server that may sit next to private systems. */
import { sendPublic } from "@agent-kit/product/effect/outbound";
import { noAnswer, type Outbound, refuse } from "@agent-sites/core";
import { Effect } from "effect";

export const outbound: Outbound["Service"] = {
  send: (request) =>
    sendPublic(request).pipe(
      Effect.catchTags({
        AddressRefused: ({ message }) => Effect.fail(refuse("upstream", message)),
        NoAnswer: ({ cause }) => Effect.fail(noAnswer(cause)),
      }),
    ),
};
