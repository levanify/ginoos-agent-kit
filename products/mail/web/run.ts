// Carries out what the state of the page asks for, and says with a message how it went.
import { Effect } from "effect";
import * as Base64 from "effect/encoding/Base64";
import { createMail, MailError } from "../src/sdk.ts";
import type { ComposingCommand, ComposingMessage, Failure } from "./composing.ts";
import type { Command, Event } from "./state.ts";

/** The SDK with promises, because the one for Effect would make the page half as large again. */
const mail = createMail();
const uuid = () => crypto.randomUUID();
const newKey = Effect.sync(uuid);
/** Asks the server, and tells what happened when it worked, and with `not` when it did not. */
const telling = <A, M>(work: () => Promise<A>, done: (a: A) => M, not: (e: Failure) => M) =>
  Effect.match(asking(work), { onSuccess: done, onFailure: not });
const asking = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({
    try: work,
    catch: (e): Failure => ({
      code: e instanceof MailError ? e.code : undefined,
      text: (e instanceof Error && e.message) || "Something went wrong.",
    }),
  });
const failed = ({ text }: Failure): Event => ({ is: "failed", text });
const accountFailed = ({ text }: Failure): Event => ({ is: "accountFailed", text });
const quiet = (work: () => void) => Effect.as(Effect.sync(work), undefined);
/** The text of the editor is not in the model, because the browser keeps it while the person writes. */
const editor = () => document.querySelector<HTMLElement>(".editor");

const fileOf = (f: File) =>
  Effect.tryPromise({ try: () => f.arrayBuffer(), catch: () => "Unable to read " + f.name }).pipe(
    Effect.map((bytes) => ({
      ...{ name: f.name, type: f.type || "application/octet-stream", size: f.size },
      data: Base64.encode(new Uint8Array(bytes)),
    })),
  );
/** Nothing is sent twice from here: a send without an answer is told as a failure, and its key stays the same. */
function runComposing(command: ComposingCommand): Effect.Effect<ComposingMessage | undefined> {
  const refused = ({ text }: Failure): ComposingMessage => ({ is: "failed", text });
  switch (command.do) {
    case "save": {
      const { accountId, draft, version } = command;
      return Effect.suspend(() => {
        const text = editor()?.innerText ?? "",
          html = editor()?.innerHTML;
        return telling(
          () => mail.account(accountId).drafts.save({ ...draft, text, html }),
          (detail): ComposingMessage => ({ is: "saved", version, detail }),
          (failure) => ({ is: "saveFailed", failure }),
        );
      });
    }
    case "saveLater":
      return Effect.as(Effect.sleep(command.wait), { is: "due", timer: command.timer });
    case "discard":
      return telling(
        () => mail.account(command.accountId).drafts.discard(command.draftId, command.revision),
        (): ComposingMessage => ({ is: "discardDone" }),
        refused,
      );
    case "send": {
      const { accountId, draftId, revision, key } = command;
      return Effect.flatMap(newKey, (next) =>
        telling(
          () => mail.account(accountId).send(draftId, revision, key),
          ({ state }): ComposingMessage => ({ is: "answered", state, key: next }),
          (e) =>
            e.code === "duplicate" ? { is: "answered", state: "duplicate", key: next } : refused(e),
        ),
      );
    }
    case "makeKey":
      return Effect.map(newKey, (key) => ({ is: "keyMade", key }));
    case "readFiles":
      return Effect.match(Effect.forEach(command.files, fileOf, { concurrency: "unbounded" }), {
        onSuccess: (files): ComposingMessage => ({ is: "filesRead", files }),
        onFailure: (text) => ({ is: "filesFailed", text }),
      });
    case "write":
      return quiet(() => {
        const el = editor();
        if (el) el.innerText = command.text;
      });
    // The page does this one itself, because the composer is gone then.
    case "finish":
      return Effect.succeed(undefined);
  }
}
/** What came of a command, or nothing when nobody waits for it. */
export function run(command: Command): Effect.Effect<Event | undefined> {
  switch (command.do) {
    case "load": {
      const { q, remote, turn } = command;
      const page = () => (remote && q.q ? mail.searchProvider(q.q, q.accountId) : mail.search(q));
      return telling(
        () => Promise.all([mail.overview(), page()]),
        ([info, page]): Event => ({ is: "loaded", turn, info, page }),
        (e) => ({ is: "loadFailed", turn, text: e.text }),
      );
    }
    case "open": {
      const { turn, message } = command;
      return telling(
        () => mail.account(message.accountId).open(message.id),
        (detail): Event => ({ is: "opened", turn, detail }),
        (e) => ({ is: "openFailed", turn, text: e.text }),
      );
    }
    case "openThread": {
      const { turn, message } = command;
      return telling(
        () => mail.account(message.accountId).thread(message.thread),
        (thread): Event => ({ is: "threadKnown", turn, thread }),
        (e) => ({ is: "openFailed", turn, text: e.text }),
      );
    }
    case "openOther": {
      const { selected, message } = command;
      return telling(
        () => mail.account(message.accountId).open(message.id),
        (detail): Event => ({ is: "otherOpened", selected, detail }),
        failed,
      );
    }
    case "change": {
      const { action, items } = command;
      const each = [...new Set(items.map((m) => m.accountId))].map((id) => {
        const ids = items.filter((m) => m.accountId === id).map((m) => m.id);
        return () => mail.account(id).update(ids, action);
      });
      return telling(
        () => Promise.all(each.map((ask) => ask())),
        (all): Event => ({ is: "changed", action, items, results: all.flat() }),
        failed,
      );
    }
    case "sync":
      return Effect.forEach(
        command.accountIds,
        (id) => Effect.exit(asking(() => mail.account(id).sync())),
        {
          concurrency: "unbounded",
        },
      ).pipe(
        Effect.map((all) => ({ is: "synced", isComplete: all.every((e) => e._tag === "Success") })),
      );
    case "status":
      return telling(
        () => mail.account(command.accountId).status(command.submission),
        ({ state }): Event => ({ is: "statusKnown", state }),
        failed,
      );
    case "endNotice":
      return Effect.as(Effect.sleep(6000), { is: "noticeEnded", turn: command.turn });
    case "show":
      return quiet(() => {
        document.querySelectorAll(".row")[command.row]?.scrollIntoView({ block: "nearest" });
      });
    case "focusSearch":
      return quiet(() => {
        document.querySelector<HTMLElement>(".search input")?.focus();
      });
    case "connect":
      return Effect.matchEffect(
        asking(() => mail.connect(command.provider, command.accountId, command.organization)),
        {
          onSuccess: ({ url }) => quiet(() => location.assign(url)),
          onFailure: (e) => Effect.succeed(accountFailed(e)),
        },
      );
    case "settings":
      return telling(
        () => mail.account(command.accountId).settings(command.name, command.signature),
        (): Event => ({ is: "accountChanged" }),
        accountFailed,
      );
    case "disconnect":
      return telling(
        () => mail.account(command.accountId).disconnect(),
        (): Event => ({ is: "accountChanged" }),
        accountFailed,
      );
    case "composing": {
      const { composer } = command;
      return Effect.map(
        runComposing(command.command),
        (message): Event | undefined => message && { is: "composing", composer, message },
      );
    }
  }
}
