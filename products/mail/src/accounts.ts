// What is true of an account, as plain functions.
import { Redacted } from "effect";
import type { AccountId } from "./inputs.ts";
import type { Grant, Kept, Local, Submission, Summary } from "./stored.ts";
import type { Account } from "./types.ts";

/** Who asks: a person, and the organizations that they are in at this moment. */
export type Who = { readonly owner: string; readonly organizations: readonly string[] };
type Person = {
  readonly person: { readonly id: string };
  readonly organizations: readonly { readonly id: string }[];
};
export const whoIs = ({ person, organizations }: Person): Who => ({
  owner: person.id,
  organizations: organizations.map((o) => o.id),
});
/** For work that goes on with an account that somebody was already allowed to use. */
export const itself = (a: Local): Who => ({
  owner: a.owner,
  organizations: a.organization ? [a.organization] : [],
});
type Made = {
  readonly id: AccountId;
  readonly owner: string;
  readonly provider: Local["provider"];
  readonly email: string;
  /** Without one it is a sample account. */
  readonly grant?: Grant | undefined;
  readonly organization?: string | null;
};
export const newAccount = ({
  id,
  owner,
  provider,
  email,
  grant,
  organization = null,
}: Made): Local => ({
  id,
  owner,
  organization,
  provider,
  email,
  name: email,
  signature: "",
  demo: !grant,
  grant,
  checkpoints: {},
  folders: {},
  collections: [],
  aliases: [email],
  synced: 0,
  partial: true,
});
/** What a browser may know of an account. Named one by one, so that a new secret in Local stays here. */
export const publicAccount = (a: Local): Account =>
  ({
    id: a.id,
    provider: a.provider,
    email: a.email,
    name: a.name,
    signature: a.signature,
    demo: a.demo,
    collections: a.collections,
    aliases: a.aliases,
    synced: a.synced,
    error: a.error,
    partial: a.partial,
    missing: a.missed?.length || undefined,
    pushError: a.pushError,
    organization: a.organization ?? undefined,
  }) satisfies Record<keyof Account, unknown>;
/** Whether it is time for the next sync. */
export const isDue = (a: Local, now: number) => now - a.synced >= 55000 && !isPaused(a, now);
/** Whether the provider wants to hear nothing yet. */
export const isPaused = (a: Local, now: number) => !!a.backoff && a.backoff > now;
/** Providers give the same address with and without capitals. */
export const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();
export const verified = (a: Local, sender: string) => a.aliases.some((x) => same(x, sender));
/** Those of whom nobody knows yet how they ended. */
export const isOpen = (s: Submission) => s.state === "checking" || s.state === "submitted";
/** Without the body and the files. A live account keeps only this. */
export function summary(m: Kept): Summary {
  const { files: _files, html: _html, text: _text, omitted: _omitted, ...rest } = m;
  return rest;
}
/** The accounts that a notification of Outlook is about. Only Outlook and we know its secret. */
export const watchedBy = (
  accounts: readonly Local[],
  event: { readonly subscriptionId: string; readonly clientState: string },
) =>
  accounts.filter(
    ({ provider, watch }) =>
      provider === "outlook" &&
      watch?.secret &&
      watch.id === event.subscriptionId &&
      Redacted.value(watch.secret) === event.clientState,
  );
