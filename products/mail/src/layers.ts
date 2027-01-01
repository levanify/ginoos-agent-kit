// What the parts of the server are made of. The start file gives them their settings, and tests give them others.
import { Layer } from "effect";
import { Mailboxes } from "./mailbox.ts";
import { Authorization } from "./oauth.ts";
import { Outside } from "./outside.ts";
import { Remotes } from "./remote.ts";
import { Setup } from "./setup.ts";

type Parts = {
  readonly setup: Setup["Service"];
  /** Instead of the network. */
  readonly fetch?: typeof fetch;
};
/** All but the database. */
export const mail = ({ setup, fetch }: Parts) =>
  Mailboxes.layer.pipe(
    Layer.provideMerge(Remotes.layer),
    Layer.provideMerge(Authorization.layer),
    Layer.provideMerge(Layer.mergeAll(Outside.layer(fetch), Setup.layer(setup))),
  );
