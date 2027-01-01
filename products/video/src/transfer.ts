/** What the pages and programs do with a project that no tool does: its files, its preview and who can open it. */
import type { SharedItem } from "@agent-access/client/effect";
import { Effect } from "effect";
import { Actor } from "./actor.ts";
import { Address } from "./address.ts";
import { mediaPath } from "./composition.ts";
import { NotAllowed, type ToolFailed } from "./errors.ts";
import { compose, projectFiles, shapeFile, threeFile } from "./film.ts";
import { probe } from "./media.ts";
import { read } from "./programs.ts";
import { Renders } from "./renders.ts";
import { Store } from "./store.ts";

export const denied = () =>
  new NotAllowed({ message: "This connection cannot perform this action." });
/** Our own files are missing or broken. That is nothing that a caller can do something about. */
// oxlint-disable-next-line kit/no-or-die -- These files come with Video, so without them it is installed wrongly.
const ours = (error: ToolFailed) => Effect.die(error);

export const downloadFilm = Effect.fnUntraced(function* (video: string, revision: number) {
  const who = yield* Actor;
  return yield* (yield* Renders).film(who, video, revision);
});

interface Upload {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
  readonly operationKey?: string | undefined;
}
/** `file` is only read for somebody who may add it. */
export const uploadMedia = Effect.fnUntraced(function* <E, R>(
  video: string,
  file: Effect.Effect<Upload, E, R>,
) {
  const store = yield* Store;
  const who = yield* Actor;
  yield* store.access(who, video, "editor");
  const { name, type, bytes, operationKey } = yield* file;
  const known = yield* probe(bytes, name, type);
  return yield* store.add(who, video, known, bytes, operationKey);
});

/** The whole project, to go on with it in HyperFrames. */
export const downloadSource = Effect.fnUntraced(
  function* (video: string) {
    const store = yield* Store;
    const who = yield* Actor;
    const cut = yield* store.read(who, video);
    const media = yield* store.assets(who, video);
    const files = yield* projectFiles(cut, media, (id) => store.asset(who, video, id));
    return { revision: cut.revision, files };
  },
  Effect.catchTag("ToolFailed", ours),
);

/** A file that the preview asks for by its name, or undefined. */
export const previewFile = Effect.fnUntraced(
  function* (video: string, name: string | undefined) {
    const store = yield* Store;
    const who = yield* Actor;
    const media = yield* store.assets(who, video);
    const own = name === "shape.js" ? shapeFile : name === "three.core.js" ? threeFile : undefined;
    if (own) return { type: "text/javascript", bytes: yield* read(own) };
    const found = media.find((item) => mediaPath(item) === name);
    return found && { type: found.type, bytes: yield* store.asset(who, video, found.id) };
  },
  Effect.catchTag("ToolFailed", ours),
);

/** The page that plays the cut. `base` is where its media are. */
export const previewPage = Effect.fnUntraced(
  function* (video: string, base: string) {
    const store = yield* Store;
    const who = yield* Actor;
    const cut = yield* store.read(who, video);
    const media = yield* store.assets(who, video);
    return yield* compose(cut, media, base);
  },
  Effect.catchTag("ToolFailed", ours),
);

/** The project as Agent Access shows and changes who can open it. Only its owner gives roles. */
export const sharedProject = Effect.fnUntraced(function* (video: string) {
  const store = yield* Store;
  const who = yield* Actor;
  const { title } = yield* store.read(who, video);
  const { role, organization } = yield* store.access(who, video);
  if (!organization) return yield* denied();
  const address = yield* Address;
  return {
    ...{ name: title, url: Address.studio(address, video), organization, publicly: false },
    roles: role === "owner" ? ["viewer", "commenter", "editor"] : [],
    list: store.shares(who, video),
    put: (share, check) => store.share(who, video, share, check),
    remove: (principal, check) => store.unshare(who, video, principal, check),
  } satisfies SharedItem<unknown, unknown>;
});
