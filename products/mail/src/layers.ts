// What the parts of the server are made of. The start file gives them their settings, and tests give them others.
import { Layer } from "effect";
import { mailboxesLayer } from "./mailbox.ts";
import { authorizationLayer } from "./oauth.ts";
import { outsideLayer } from "./outside.ts";
import { remotesLayer } from "./remote.ts";
import { Setup, setupLayer } from "./setup.ts";

type Parts = {
  readonly setup: Setup["Service"];
  /** Instead of the network. */
  readonly fetch?: typeof fetch;
};
/** All but the database. */
export const mail = ({ setup, fetch }: Parts) =>
  mailboxesLayer.pipe(
    Layer.provideMerge(remotesLayer),
    Layer.provideMerge(authorizationLayer),
    Layer.provideMerge(Layer.mergeAll(outsideLayer(fetch), setupLayer(setup))),
  );
