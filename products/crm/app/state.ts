/** What happens to the page. Nothing here waits, asks the server or touches the screen. */
import { Result } from "effect";
import type { Call } from "../src/calls.ts";
import type { Workspace } from "../src/model.ts";
import {
  answered,
  type Filing,
  nothingYet,
  refused,
  type Step,
  submit,
} from "./filing.ts";
import type {
  Choices,
  Command,
  Dialog,
  Failure,
  Focus,
  Message,
  Model,
  Saving,
} from "./model.ts";
import type { Editing, Page } from "./names.ts";

export const start = (organization?: string): Model => ({
  ...{ failure: undefined, organization, member: undefined },
  ...{ ended: false, asked: 0 },
  ...{ page: "Today", tab: "Open", pipeline: "Sales", query: "" },
  ...{ menu: false, choosing: false, dialog: undefined, dialogs: 0 },
  ...{ saving: undefined, failed: undefined, notice: "", notices: 0 },
});

type Next = readonly [Model, readonly Command[]];

const hasEnded = ({ code }: Failure) => code === "signed_out";
const isShut = ({ status }: Failure) => status === 401 || status === 403;

/** What a new form starts with. */
const choicesFor = ({ draft }: Editing, { pipelines }: Workspace): Choices => {
  const pipeline = draft.pipeline ?? "Sales";
  return {
    pipeline,
    stage: draft.stage ?? pipelines[pipeline][0],
    roles: draft.roles ?? [],
    followsUp: false,
  };
};

const show = (model: Model, focus: Focus): Model => {
  const id = model.dialogs + 1;
  return {
    ...model,
    ...{ dialogs: id, dialog: { ...focus, id } },
    ...{ query: "", failed: undefined, choosing: false },
  };
};
const edit = (model: Model, editing: Editing): Model =>
  model.loaded
    ? show(model, {
        ...{ mode: "edit", editing, filing: nothingYet },
        choices: choicesFor(editing, model.loaded.workspace),
      })
    : model;
const visit = (model: Model, page: Page, tab = "Open"): Model => ({
  ...{ ...model, page, tab },
  ...{ query: "", menu: false, failed: undefined },
});
const load = (model: Model): Next => {
  const asked = model.asked + 1;
  return [{ ...model, asked }, [{ do: "load", asked }]];
};

/** Something ended that somebody saved. The page is brought up to date after it, however it ended. */
const finished = (
  { saving, ...rest }: Model,
  filing: Filing | undefined,
  failure?: Failure,
): Next => {
  const from = saving?.from;
  let model: Model = { ...rest, saving: undefined };
  const { dialog } = model;
  // Another dialog may be open by now, and is not the one that was saved.
  const isOpen = dialog !== undefined && dialog.id === from;
  if (failure) {
    if (isOpen && dialog.mode === "edit" && filing)
      model = { ...model, dialog: { ...dialog, filing } };
    model = hasEnded(failure)
      ? { ...model, ended: true }
      : { ...model, failed: { from, why: failure.message } };
    return load(model);
  }
  const notices = model.notices + 1;
  const [next, commands] = load({
    ...model,
    ...{ dialog: isOpen ? undefined : dialog },
    ...{ notice: saving?.done ?? "", notices },
  });
  return [next, [{ do: "wait", notice: notices }, ...commands]];
};
/** Goes on with the save of a form. */
const go = (
  model: Model,
  saving: Saving,
  editing: Editing,
  step: Step,
): Next => {
  const { filing } = step;
  const now = { ...model, saving: { ...saving, form: { editing, filing } } };
  if (step.is === "done") return finished(now, filing);
  const call = filing.unanswered[step.at]?.call;
  return call
    ? [now, [{ do: "send", call, at: step.at }]]
    : finished(now, filing);
};

function send(model: Model, saving: Saving, call: Call): Next {
  if (model.saving) return [model, []];
  const next = { ...model, saving, failed: undefined };
  return [next, [{ do: "send", call, at: 0 }]];
}

function after(model: Model, message: Message): Next {
  const { dialog } = model;
  switch (message.is) {
    case "sync":
      return load(model);
    case "loaded": {
      if (message.asked !== model.asked) return [model, []];
      const { me, workspace } = message;
      const member = model.member ?? workspace.me.id;
      const theirs = member === workspace.me.id;
      const next = { ...model, member, ended: !theirs, failure: undefined };
      return [theirs ? { ...next, loaded: { me, workspace } } : next, []];
    }
    case "not loaded": {
      if (message.asked !== model.asked) return [model, []];
      const { failure } = message;
      // Somebody who left the organization of this tab goes on in the next one, on a page that is opened again.
      if (failure.code === "forbidden" && model.organization && !model.member) {
        const [next, commands] = load({ ...model, organization: undefined });
        return [next, [{ do: "forget organization" }, ...commands]];
      }
      // Whoever may not come in any more must not keep looking at what is on the page. It stays hidden until
      // the same member is back, also when the network goes away.
      return [{ ...model, failure, ended: model.ended || isShut(failure) }, []];
    }
    case "visit":
      return [visit(model, message.page, message.tab), []];
    case "open pipeline": {
      const { pipeline = model.pipeline } = message;
      return [visit({ ...model, pipeline }, "deals"), []];
    }
    case "choose tab":
      return [{ ...model, tab: message.tab }, []];
    case "choose pipeline":
      return [{ ...model, pipeline: message.pipeline }, []];
    case "search":
      return [{ ...model, query: message.query }, []];
    case "open menu":
      return [{ ...model, menu: true }, []];
    case "close menu":
      return [{ ...model, menu: false }, []];
    case "press New":
      return [{ ...model, choosing: !model.choosing }, []];
    case "click elsewhere":
      return [model.choosing ? { ...model, choosing: false } : model, []];
    case "escape":
      return [{ ...model, menu: false, choosing: false, query: "" }, []];
    case "open":
      return [show(model, { mode: "view", item: message.item }), []];
    case "edit":
      return [edit(model, message.editing), []];
    case "create": {
      const { kind, draft = {} } = message;
      return [edit(model, { kind, draft }), []];
    }
    case "open import":
      return [show(model, { mode: "import", chosen: 0, why: "" }), []];
    case "close": {
      // What failed after its form was closed is said when no other form is in the way.
      const { failed } = model;
      const isOver = failed?.from === dialog?.id;
      return [
        {
          ...{ ...model, dialog: undefined },
          failed: isOver ? undefined : failed,
        },
        [],
      ];
    }
    case "change form": {
      if (dialog?.mode !== "edit") return [model, []];
      const choices = { ...dialog.choices, ...message.choices };
      return [{ ...model, dialog: { ...dialog, choices } }, []];
    }
    case "submit": {
      if (dialog?.mode !== "edit" || model.saving) return [model, []];
      const { id, editing, filing } = dialog;
      const { data, key } = message;
      const saving: Saving = {
        ...{ from: id, done: "Saved" },
        form: { editing, filing },
      };
      const next = { ...model, saving, failed: undefined };
      const step = submit(filing, editing, data, key);
      if (Result.isFailure(step))
        return finished(next, filing, { message: step.failure });
      return go(next, saving, editing, step.success);
    }
    case "toggle": {
      const { id, version, status } = message.task;
      const done = status === "Done";
      const changes = { status: done ? "Open" : "Done" };
      const saving = {
        from: dialog?.id,
        done: done ? "Reopened" : "Follow-up completed",
      };
      return send(model, saving, {
        ...{ method: "PATCH", path: `tasks/${encodeURIComponent(id)}` },
        ...{ data: { version, changes }, key: message.key },
      });
    }
    case "import": {
      if (dialog?.mode !== "import" || !dialog.file) return [model, []];
      const saving = { from: dialog.id, done: "Import complete" };
      return send(model, saving, {
        ...{ method: "POST", path: "import", key: message.key },
        data: { csv: dialog.file.csv, commit: true },
      });
    }
    case "saved": {
      const { saving } = model;
      if (!saving) return [model, []];
      if (!saving.form || !message.record) return finished(model, undefined);
      const { editing, filing } = saving.form;
      const { at, record, key } = message;
      const step = answered(filing, at, record, editing, key);
      if (Result.isFailure(step)) {
        const [known, why] = step.failure;
        return finished(model, known, { message: why });
      }
      return go(model, saving, editing, step.success);
    }
    case "not saved": {
      const { saving } = model;
      if (!saving) return [model, []];
      const { at, failure } = message;
      if (!saving.form) return finished(model, undefined, failure);
      const { editing, filing } = saving.form;
      const { code, status } = failure;
      const step = refused(
        filing,
        at,
        code !== undefined && status !== undefined
          ? { code, status }
          : undefined,
      );
      if (step.is === "refused") return finished(model, step.filing, failure);
      return go(model, saving, editing, step);
    }
    case "ask history": {
      if (dialog?.mode !== "view") return [model, []];
      const { id, item } = dialog;
      return [model, [{ do: "read history", from: id, item }]];
    }
    case "history": {
      if (dialog?.mode !== "view" || dialog.id !== message.from)
        return [model, []];
      const { id, item } = dialog;
      const { changes } = message;
      return [
        {
          ...{ ...model, failed: undefined },
          dialog: { mode: "history", id, item, changes },
        },
        [],
      ];
    }
    case "no history": {
      const { from, failure } = message;
      return [{ ...model, failed: { from, why: failure.message } }, []];
    }
    case "choose file": {
      if (dialog?.mode !== "import") return [model, []];
      const { id } = dialog;
      const chosen = dialog.chosen + 1;
      const { file } = message;
      return [
        { ...model, dialog: { id, mode: "import", chosen, why: "" } },
        file ? [{ do: "read file", from: id, chosen, file }] : [],
      ];
    }
    case "file read":
    case "file not read": {
      const { from, chosen } = message;
      if (dialog?.mode !== "import") return [model, []];
      if (dialog.id !== from || dialog.chosen !== chosen) return [model, []];
      const read =
        message.is === "file read"
          ? { file: { csv: message.csv, preview: message.preview } }
          : { why: message.why };
      return [{ ...model, dialog: { ...dialog, ...read } }, []];
    }
    case "said":
      return [
        message.notice === model.notices ? { ...model, notice: "" } : model,
        [],
      ];
  }
}

/** Whether somebody has something open that they filled in, and that must not be lost. */
export const isFilling = ({ dialog }: Model) =>
  dialog?.mode === "import" || dialog?.mode === "edit";
/** Whether there is nothing on the page any more that they may see. */
const isOver = (model: Model) =>
  model.loaded
    ? model.ended && !isFilling(model)
    : model.failure !== undefined && hasEnded(model.failure);

/** What the page knows after `message`, and what has to be done. */
export function update(model: Model, message: Message): Next {
  const [next, commands] = after(model, message);
  return isOver(next) && !isOver(model)
    ? [next, [...commands, { do: "sign in again" }]]
    : [next, commands];
}

/** What went wrong, for the page itself. A dialog that is open says what is about it. */
export const alertOf = ({ failed, failure, dialog }: Model): string => {
  if (dialog) return "";
  if (failed?.why) return failed.why;
  return failure
    ? `This page could not be brought up to date. ${failure.message}`
    : "";
};
export const alertIn = ({ failed }: Model, dialog: Dialog): string =>
  failed?.from === dialog.id ? failed.why : "";
