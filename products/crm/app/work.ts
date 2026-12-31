/** Does what the model asked for, and says what came of it. */
import { newId } from "@agent-kit/product/effect";
import { Effect } from "effect";
import {
  Everything,
  History,
  Imported,
  Myself,
  RowOf,
} from "../src/answers.ts";
import {
  type Connection,
  call,
  type NoAnswer,
  noAnswer,
  type Refused,
} from "../src/calls.ts";
import { forgetOrganization, signInAgain, token } from "./browser.ts";
import type { Command, Failure, Message, Model } from "./model.ts";

const NOTICE = "3 seconds";
const failureOf = (error: Refused | NoAnswer): Failure =>
  error._tag === "Refused"
    ? { message: error.message, code: error.code, status: error.status }
    : { message: error.message };

/** `model` is the page as it is now: requests are for its member and organization. */
export const work = Effect.fn("page.work")(function* (
  command: Command,
  { organization, member }: Model,
) {
  const connection: Connection = { url: "", token, organization, member };
  /** What to say after it, if anything. */
  const said = (message: Message) => message;
  switch (command.do) {
    case "load": {
      const { asked } = command;
      const get = { method: "GET" };
      const both = {
        me: call(connection, { ...get, path: "me" }, Myself),
        workspace: call(connection, { ...get, path: "workspace" }, Everything),
      };
      return yield* Effect.match(
        Effect.all(both, { concurrency: "unbounded" }),
        {
          onSuccess: (answer) => said({ is: "loaded", asked, ...answer }),
          onFailure: (error) =>
            said({ is: "not loaded", asked, failure: failureOf(error) }),
        },
      );
    }
    case "send": {
      const { at } = command;
      const isImport = command.call.path === "import";
      const key = yield* newId;
      const answer: Effect.Effect<
        { id: string; version: number } | undefined,
        Refused | NoAnswer
      > = isImport
        ? Effect.as(call(connection, command.call, Imported), undefined)
        : call(connection, command.call, RowOf());
      return yield* Effect.match(answer, {
        onSuccess: (record) => said({ is: "saved", at, record, key }),
        onFailure: (error) =>
          said({ is: "not saved", at, failure: failureOf(error) }),
      });
    }
    case "read history": {
      const { from, item } = command;
      const path = `${item.kind}/${encodeURIComponent(item.record.id)}/history`;
      return yield* Effect.match(
        call(connection, { method: "GET", path }, History),
        {
          onSuccess: (changes) => said({ is: "history", from, changes }),
          onFailure: (error) =>
            said({ is: "no history", from, failure: failureOf(error) }),
        },
      );
    }
    case "read file": {
      const { from, chosen, file } = command;
      const read = Effect.gen(function* () {
        const csv = yield* Effect.tryPromise({
          try: () => file.text(),
          catch: noAnswer,
        });
        const data = { csv, commit: false };
        const key = yield* newId;
        const asked = { method: "POST", path: "import", data, key };
        return { csv, preview: yield* call(connection, asked, Imported) };
      });
      return yield* Effect.match(read, {
        onSuccess: (both) => said({ is: "file read", from, chosen, ...both }),
        onFailure: ({ message }) =>
          said({ is: "file not read", from, chosen, why: message }),
      });
    }
    case "wait":
      yield* Effect.sleep(NOTICE);
      return said({ is: "said", notice: command.notice });
    case "forget organization":
      return yield* Effect.sync(forgetOrganization);
    case "sign in again":
      return yield* Effect.sync(signInAgain);
  }
});
