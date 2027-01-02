/** Requests to the internet, from a server that may sit next to private systems. */
import { AccessUnreachable } from "@agent-access/client/effect";
import { sendPublic } from "@miso-agent-stack/product/effect/outbound";
import { Effect } from "effect";
import { failed } from "../errors.ts";

export const outbound = (request: Request) =>
  sendPublic(request).pipe(
    Effect.catchTags({
      AddressRefused: ({ message }) => Effect.fail(new AccessUnreachable({ message })),
      NoAnswer: ({ cause }) => Effect.fail(failed(cause)),
    }),
  );
