// What the settings say of this server, for those who work with it.
import type { Redacted } from "effect";

/** An app at a provider that people let into their mailbox. */
export type Client = { readonly id: string; readonly secret: Redacted.Redacted };
/** How each provider says that there is new mail. Without it the server only asks every minute. */
export type Push = {
  readonly google?: {
    readonly topic: string;
    readonly subscription: string;
    readonly serviceAccount: string;
  };
  readonly microsoft?: boolean;
};
/** What the server is at its providers. */
export type Facts = {
  readonly origin: string;
  readonly clients: { readonly gmail?: Client; readonly outlook?: Client };
  readonly push?: Push;
};
