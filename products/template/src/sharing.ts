/** What only a person can do, on the page: see and change who can open a note. No agent has a tool for it. */
import { answerSharing, People } from "@agent-access/client/effect";
import type { Ask } from "@miso-agent-stack/product/effect";
import { Effect, Schema } from "effect";
import { Actor, Site } from "./actor.ts";
import { NoteId, NoteNotFound } from "./model.ts";
import { pageOf } from "./product.ts";
import { Store } from "./store.ts";

const isNoteId = Schema.is(NoteId);

/** Under the address of an organization. */
export const sharingPath = "/notes/:note/sharing";
export const shareNote = Effect.fn("shareNote")(function* ({
  params: { note = "" },
  request,
}: Ask) {
  if (!isNoteId(note))
    return yield* new NoteNotFound({
      message: "There is no such note, or it is not shared with you.",
    });
  const store = yield* Store;
  const { organization, identity } = yield* Actor;
  const { origin } = yield* Site;
  const { title } = yield* store.read(note);
  const people = yield* People;
  return yield* answerSharing(people, request, identity, {
    name: title,
    url: pageOf(origin, organization, note),
    organization,
    publicly: false,
    roles: (yield* store.role(note)) === "owner" ? ["viewer", "editor", "owner"] : [],
    list: store.shares(note),
    put: (share, check) => store.share(note, share, check),
    remove: (principal, check) => store.unshare(note, principal, check),
  });
});

/** Fails while nothing can be read. */
export const isHealthy = Effect.flatMap(Store, ({ check }) => check);
