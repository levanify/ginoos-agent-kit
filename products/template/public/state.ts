/**
 * What the page shows, and what happens next. `update` is the only place that decides: it takes what happened and
 * gives the new state, and what to ask the server. `public/page.ts` does the asking and draws the state.
 */
import type { Connecting, Identity } from "@agent-access/client";
import type { Content, Note, Summary, Version } from "../src/model.ts";

export type Me = Pick<Identity, "organizations"> & { connecting: Connecting };
export type View = Note & { readonly history: readonly Version[]; readonly writable: boolean };
/** What was typed and is not saved, and the revision that it was typed into. */
export type Draft = Content & { readonly revision: number };
export type Problem = { readonly message: string; readonly code?: unknown };

export interface Model {
  readonly organization: string;
  readonly me?: Me;
  readonly open?: View;
  /** What was clicked last. Until its answer is there, `open` is still the one before. */
  readonly chosen?: string;
  readonly drafts: ReadonlyMap<string, Draft>;
  readonly text: string;
  /** Where the part of the list begins that is shown. */
  readonly after: string;
  readonly found: { readonly notes: readonly Summary[]; readonly next: string | null };
  readonly saving: boolean;
  /** Of a new one that is not there yet. Until it worked, trying again is the same change. */
  readonly changeId?: string;
  readonly status: "" | "Saved" | Problem;
}
type Write = {
  readonly do: "write";
  readonly what: "edits" | "restore";
  readonly id: string;
  readonly input: Partial<Content> & { readonly revision: number; readonly from?: number };
  /** What was typed when it was sent. */
  readonly draft?: Draft | undefined;
};
/** What the server is asked, or the browser is told. */
export type Wanted =
  | { readonly do: "list"; readonly text: string; readonly after: string }
  | { readonly do: "view"; readonly id: string; readonly isNew?: boolean }
  | { readonly do: "create"; readonly changeId: string }
  | Write
  | { readonly do: "address"; readonly id: string }
  | { readonly do: "select title" };
export type Message =
  | { readonly is: "started"; readonly me: Me; readonly id: string | null }
  | { readonly is: "chosen"; readonly id: string }
  | { readonly is: "typed"; readonly title: string; readonly body: string }
  | { readonly is: "save" | "discarded" }
  | { readonly is: "restore"; readonly from: number }
  | { readonly is: "create"; readonly changeId: string }
  | { readonly is: "searched"; readonly text: string }
  | { readonly is: "moved"; readonly after: string }
  | { readonly is: "listed"; readonly wanted: Wanted; readonly found: Model["found"] }
  | { readonly is: "viewed"; readonly view: View; readonly isNew: boolean }
  | { readonly is: "created"; readonly id: string }
  | { readonly is: "written"; readonly wanted: Write; readonly saved: Note }
  | { readonly is: "failed"; readonly wanted: Wanted; readonly problem: Problem };
type Next = readonly [Model, readonly Wanted[]];

export const empty = (organization: string): Model => ({
  ...{ organization, drafts: new Map(), text: "", after: "", saving: false, status: "" },
  found: { notes: [], next: null },
});
const list = ({ text, after }: Model): Wanted => ({ do: "list", text, after });
/** What the fields hold. */
export const shown = ({ drafts, open }: Model): Content | undefined =>
  open && (drafts.get(open.id) ?? open);
/** Whether somebody else saved it since something was typed into it. */
export function isNewer({ drafts, open }: Model): boolean {
  const draft = open && drafts.get(open.id);
  return draft !== undefined && draft.revision !== open?.revision;
}

function choose(model: Model, id: string, isNew = false): Next {
  return [{ ...model, chosen: id }, [{ do: "view", id, isNew }]];
}
function withDraft({ drafts }: Model, id: string, draft: Draft | undefined): Model["drafts"] {
  const next = new Map(drafts);
  if (draft) next.set(id, draft);
  else next.delete(id);
  return next;
}
function write(model: Model, wanted: Write): Next {
  // A second click while the first is on its way asks for the same.
  if (model.saving) return [model, []];
  return [{ ...model, saving: true, status: "" }, [wanted]];
}
function written(model: Model, { what, id, draft }: Write, saved: Note): Next {
  const { open, chosen } = model;
  const now = model.drafts.get(id);
  // What was typed while it was on its way is not saved yet, and is for the new revision.
  const stays = now === draft ? undefined : now && { ...now, revision: saved.revision };
  const next: Model = {
    ...{ ...model, saving: false, status: "Saved" },
    ...(what === "edits" && { drafts: withDraft(model, id, stays) }),
    ...(open?.id === id && { open: { ...open, ...saved } }),
  };
  return [next, [chosen === id ? { do: "view", id } : list(next)]];
}
function failed(before: Model, wanted: Wanted, problem: Problem): Next {
  const model: Model = { ...before, status: problem };
  if (wanted.do === "view" && model.chosen === wanted.id) {
    // The one before is still there.
    const { chosen: _, ...others } = model;
    return [others.open ? { ...others, chosen: others.open.id } : others, []];
  }
  if (wanted.do !== "write") return [model, []];
  const isOld = problem.code === "changed_since" && model.chosen === wanted.id;
  return [{ ...model, saving: false }, isOld ? [{ do: "view", id: wanted.id }] : []];
}

export function update(before: Model, message: Message): Next {
  const { open } = before;
  /** Whoever does something has read what stood there. */
  const model: Model = { ...before, status: "" };
  switch (message.is) {
    case "started": {
      const { me, id } = message;
      const next = {
        ...model,
        me,
        organization: model.organization || (me.organizations[0]?.id ?? ""),
      };
      return id ? choose(next, id) : [next, [list(next)]];
    }
    case "chosen":
      return choose(model, message.id);
    case "typed": {
      if (!open) return [before, []];
      const { revision } = before.drafts.get(open.id) ?? open;
      const { title, body } = message;
      return [{ ...before, drafts: withDraft(before, open.id, { title, body, revision }) }, []];
    }
    case "save": {
      if (!open) return [before, []];
      const { id, revision } = open;
      const draft = before.drafts.get(id);
      const { title, body } = draft ?? open;
      return write(before, {
        do: "write",
        what: "edits",
        id,
        input: { title, body, revision },
        draft,
      });
    }
    case "restore": {
      if (!open) return [before, []];
      const { id, revision } = open;
      return write(before, {
        do: "write",
        what: "restore",
        id,
        input: { revision, from: message.from },
      });
    }
    case "discarded":
      if (!open) return [before, []];
      return choose({ ...model, drafts: withDraft(model, open.id, undefined) }, open.id);
    case "create": {
      const changeId = model.changeId ?? message.changeId;
      return [{ ...model, changeId }, [{ do: "create", changeId }]];
    }
    case "searched": {
      const next = { ...model, text: message.text, after: "" };
      return [next, [list(next)]];
    }
    case "moved": {
      const next = { ...model, after: message.after };
      return [next, [list(next)]];
    }
    case "listed": {
      const { wanted, found } = message;
      const isLate =
        wanted.do !== "list" || wanted.text !== before.text || wanted.after !== before.after;
      return [isLate ? before : { ...before, found }, []];
    }
    case "viewed": {
      const { view, isNew } = message;
      // Another one was chosen since.
      if (before.chosen !== view.id) return [before, []];
      const next = { ...before, open: view };
      const select: Wanted[] = isNew ? [{ do: "select title" }] : [];
      return [next, [{ do: "address", id: view.id }, ...select, list(next)]];
    }
    case "created": {
      const { changeId: _, ...next } = before;
      return choose(next, message.id, true);
    }
    case "written":
      return written(before, message.wanted, message.saved);
    case "failed":
      return failed(before, message.wanted, message.problem);
  }
}
