/** What happens next: the only place that changes the model. It calculates, and leaves the rest to `perform`. */
import type { Edit, Project } from "../src/model.js";
import { plan, same } from "./drafts.ts";
import type { Command, Failure, Job, Message, Model } from "./model.ts";

type Next = readonly [Model, readonly Command[]];
/** These refusals come after the server has looked whether it did the same request before. */
const LATE = ["conflict", "missing", "invalid"];
const NO_ANSWER =
  "No answer came, so this may be saved or not. Save again to find out. It will not be done twice.";

const stay = (model: Model): Next => [model, []];
const isFilling = ({ dialog }: Model) => dialog?.saves === true;
const isOpen = ({ dialog }: Model, id: number | undefined) =>
  dialog !== undefined && dialog.id === id;

/** Does more after what happened before. */
function then([model, commands]: Next, next: (model: Model) => Next): Next {
  const [last, more] = next(model);
  return [last, [...commands, ...more]];
}
const also =
  (...commands: Command[]) =>
  (model: Model): Next => [model, commands];

const load =
  (key?: string, task?: string) =>
  (model: Model): Next => {
    const { organization, current } = model;
    const run = model.run + 1;
    return [
      { ...model, run },
      [{ type: "load", run, key: key ?? current, organization, task }],
    ];
  };
const switchTo = (key: string, task?: string) => (model: Model) =>
  load(key, task)({ ...model, tab: "Board", filter: {} });
const close =
  (dialog: number | undefined) =>
  (model: Model): Next =>
    dialog !== undefined && isOpen(model, dialog)
      ? [{ ...model, dialog: undefined }, [{ type: "close", dialog }]]
      : stay(model);

/** The session is over: whoever is here now may not see this workspace. A form keeps what was typed in it. */
function fail({ message, code }: Failure, title = "") {
  return (model: Model): Next => {
    if (code !== "signedOut")
      return [model, [{ type: "warn", text: title + message }]];
    const { name } = model.me.person;
    return [
      { ...model, ended: true },
      [isFilling(model) ? { type: "signIn", name } : { type: "reload" }],
    ];
  };
}

const withJob = (model: Model, job: Job): Model => ({
  ...model,
  jobs: [...model.jobs.filter(({ id }) => id !== job.id), job],
});
const withoutJob = (model: Model, { id }: Job): Model => ({
  ...model,
  jobs: model.jobs.filter((job) => job.id !== id),
});
const send = (model: Model, job: Job): Next => [
  withJob(model, { ...job, state: "sent" }),
  [
    {
      type: "send",
      job: job.id,
      organization: job.organization,
      change: job.change,
    },
  ],
];
const changeOf = (project: Project, edits: Edit[], requestId: string) => ({
  project: project.key,
  expectedRevision: project.revision,
  requestId,
  edits,
});
/** Says why nothing was saved. A form that is closed by now is named, because another one can be open. */
function giveUp(model: Model, job: Job, error: Failure): Next {
  const isClosed = job.work.type !== "click" && !isOpen(model, job.dialog);
  const title = isClosed && !model.ended ? job.title + ": " : "";
  return fail(error, title)(withoutJob(model, job));
}
const finish = (model: Model, job: Job) =>
  then(close(job.dialog)(withoutJob(model, job)), load());

/** Where a task is, for a click, which counts if that is still so. */
const placeOf = (project: Project, edit: Edit) => {
  const t = "task" in edit && project.tasks.find(({ id }) => id === edit.task);
  return t ? [t.column, t.archived] : project.archived;
};

/** Somebody else was first, so this is the project as it is now. */
function changed(
  model: Model,
  job: Job,
  { project, now, requestId }: Extract<Message, { type: "changed" }>,
): Next {
  // Nobody was first: something else is in the way, such as a column that is full.
  if (project.revision === job.change.expectedRevision)
    return giveUp(model, job, { message: job.refusal ?? NO_ANSWER });
  const again = (edits: Edit[]) =>
    send(model, {
      ...job,
      change: changeOf(project, edits, requestId),
      isUnsure: false,
    });
  if (job.work.type === "click") {
    const { edit, seen } = job.work;
    if (same(placeOf(project, edit), placeOf(seen, edit))) return again([edit]);
    const what = "task" in edit ? edit.task : seen.name;
    const text = what + " was changed meanwhile. Look at it again.";
    return then(finish(model, job), also({ type: "warn", text }));
  }
  if (job.work.type !== "form" || !now) return stay(model);
  const { draft } = job.work;
  const { all, clashes, edits } = plan(draft, project, now);
  if (clashes.length) {
    const { dialog } = model;
    if (!dialog || dialog.id !== job.dialog)
      return giveUp(model, job, {
        message: "This was not saved. Somebody else changed it too.",
      });
    return [
      { ...withoutJob(model, job), dialog: { ...dialog, project } },
      [{ type: "ask", dialog: dialog.id, draft, project, clashes, all }],
    ];
  }
  if (typeof edits === "string") return giveUp(model, job, { message: edits });
  return edits.length ? again(edits) : finish(model, job);
}

/** An answer to a change that this page sent. */
function answered(
  model: Model,
  job: Job,
  message: Extract<Message, { job: number }>,
): Next {
  switch (message.type) {
    case "saved": {
      if (job.work.type !== "project" || !isOpen(model, job.dialog))
        return finish(model, job);
      const next = close(job.dialog)(withoutJob(model, job));
      return then(next, switchTo(job.change.project));
    }
    case "lost":
      // Nobody can save it again in a form that is closed.
      if (job.work.type !== "click" && !isOpen(model, job.dialog))
        return giveUp(model, job, { message: NO_ANSWER });
      return [
        withJob(model, { ...job, state: "lost", isUnsure: true }),
        [{ type: "warn", text: NO_ANSWER }],
      ];
    case "refused": {
      const { error } = message;
      // It was refused before the server looked, so nobody knows about the first time.
      if (job.isUnsure && !LATE.includes(error.code ?? ""))
        return fail(error)(withJob(model, { ...job, state: "lost" }));
      if (error.code !== "conflict" || job.work.type === "project")
        return giveUp(model, job, error);
      const asked: Job = { ...job, isUnsure: false, refusal: error.message };
      const isPartial = model.space.directoryPartial;
      return [withJob(model, asked), [{ type: "look", job: asked, isPartial }]];
    }
    case "changed":
      return changed(withPeople(model, message.people), job, message);
  }
}
const withPeople = (
  model: Model,
  more: readonly { id: string; name: string }[],
) =>
  more.length
    ? {
        ...model,
        people: new Map([
          ...model.people,
          ...more.map(({ id, name }) => [id, name] as const),
        ]),
      }
    : model;

/** What was sent and got no answer is sent again as it was. What is on its way is not sent twice. */
function repeat(model: Model, job: Job | undefined): Next | undefined {
  if (!job) return undefined;
  if (job.state === "sent") return stay(model);
  return then([model, [{ type: "hush" }]], () => send(model, job));
}

export function update(model: Model, message: Message): Next {
  const { dialog, project, organization } = model;
  switch (message.type) {
    case "saved":
    case "refused":
    case "lost":
    case "changed": {
      const job = model.jobs.find(({ id }) => id === message.job);
      return job ? answered(model, job, message) : stay(model);
    }
    case "started": {
      const { me } = message;
      const [first] = me.organizations;
      if (!first) return stay({ ...model, me, stage: "nowhere" });
      return load()({ ...model, me, organization: first.id });
    }
    case "load":
      return load(message.key)(model);
    case "loaded": {
      const { run, key, space, people, task } = message;
      // Buttons in a form are about the project that is shown, so it does not change behind one.
      const isLate = key !== model.current && isFilling(model);
      if (run !== model.run || isLate) return stay(model);
      const next: Model = {
        ...withPeople({ ...model, people: new Map() }, people),
        stage: "open",
        space,
        project: message.project,
        current: message.project?.key ?? "",
        // The page shows now whether a click without an answer was done. The same click later is a new one.
        jobs: model.jobs.filter(
          ({ work, state }) => work.type !== "click" || state !== "lost",
        ),
      };
      return [next, task === undefined ? [] : [{ type: "openTask", id: task }]];
    }
    case "failed":
      return fail(message.error)(
        model.stage === "starting" ? { ...model, stage: "failed" } : model,
      );
    case "looked":
      return message.run !== model.run ||
        dialog ||
        same(message.space, model.space)
        ? stay(model)
        : load()(model);
    case "tab":
      return stay({ ...model, tab: message.tab });
    case "filter": {
      const { filter, tab = model.tab } = message;
      return stay({ ...model, filter, tab });
    }
    case "search": {
      const { text: _, ...others } = model.filter;
      const { text } = message;
      return stay({ ...model, filter: text ? { ...others, text } : others });
    }
    case "project":
      return switchTo(message.key)(model);
    case "task": {
      const { id } = message;
      const [key = ""] = id.split("-");
      return key === model.current
        ? [model, [{ type: "openTask", id }]]
        : switchTo(key, id)(model);
    }
    case "organization":
      return switchTo("")({
        ...model,
        organization: message.id,
        stage: "blank",
      });
    case "opened":
      return stay({ ...model, dialog: message.dialog });
    case "closed": {
      const { id } = message;
      const next: Model = {
        ...model,
        dialog: isOpen(model, id) ? undefined : dialog,
        jobs: model.jobs.filter((job) => job.id !== id || job.state === "sent"),
      };
      return [next, next.ended && !next.dialog ? [{ type: "reload" }] : []];
    }
    case "submit": {
      const shown = dialog?.project;
      if (!dialog || !shown) return stay(model);
      const { id, title } = dialog;
      const waiting = repeat(
        model,
        model.jobs.find((job) => job.id === id),
      );
      if (waiting) return waiting;
      const { draft, requestId } = message;
      const { edits } = plan(draft, shown, draft.before);
      if (typeof edits === "string")
        return [model, [{ type: "warn", text: edits }]];
      const hushed: Next = [model, [{ type: "hush" }]];
      if (!edits.length) return then(then(hushed, close(id)), load());
      return then(hushed, (model) =>
        send(model, {
          ...{ id, title, organization, dialog: id, state: "sent" },
          work: { type: "form", draft },
          change: changeOf(shown, edits, requestId),
          isUnsure: false,
        }),
      );
    }
    case "create": {
      if (!dialog) return stay(model);
      const { id, title } = dialog;
      const { change } = message;
      return (
        repeat(
          model,
          model.jobs.find((job) => job.id === id),
        ) ??
        then([model, [{ type: "hush" }]], (model) =>
          send(model, {
            ...{ id, title, organization, dialog: id, state: "sent" },
            ...{ work: { type: "project" }, change, isUnsure: false },
          }),
        )
      );
    }
    case "click": {
      if (!project) return stay(model);
      const { id, edit, requestId } = message;
      const before = model.jobs.find(
        ({ work, change }) =>
          work.type === "click" &&
          change.project === project.key &&
          same(work.edit, edit),
      );
      return (
        repeat(model, before) ??
        send(model, {
          ...{ id, title: "", organization, dialog: dialog?.id, state: "sent" },
          work: { type: "click", edit, seen: project },
          change: changeOf(project, [edit], requestId),
          isUnsure: false,
        })
      );
    }
  }
}
