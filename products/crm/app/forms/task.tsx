import { day } from "../../src/client.ts";
import {
  About,
  Check,
  Choose,
  Form,
  type FormProps,
  Input,
  Notes,
  orNull,
  Owner,
  text,
} from "./fields.tsx";

export function TaskForm({
  w,
  record,
  draft,
  busy,
  submit,
}: FormProps<"tasks">) {
  const { interactionId } = draft;
  const inheritsPrivacy = !!interactionId && !!draft.private;
  return (
    <Form
      kind="tasks"
      busy={busy}
      submit={submit}
      read={(form) => ({
        personIds: form.getAll("personIds"),
        companyIds: form.getAll("companyIds"),
        due: text(form, "due"),
        snoozeUntil: orNull(form, "snoozeUntil"),
        status: text(form, "status"),
        priority: text(form, "priority"),
        ownerId: text(form, "ownerId"),
        timeZone:
          record?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(!record && !inheritsPrivacy && { private: form.has("private") }),
        ...(!record &&
          (interactionId
            ? { interactionId }
            : { dealIds: form.getAll("dealIds") })),
      })}
    >
      <Input label="Title" name="name" value={draft.name} required />
      <About w={w} draft={draft} deals={!record && !interactionId} />
      {!record &&
        (inheritsPrivacy ? (
          <small>
            This follow-up inherits the private interaction’s visibility.
          </small>
        ) : (
          <Check label="Private to me" name="private" value={draft.private} />
        ))}
      <Notes value={draft.notes} />
      <div className="pair">
        <Input
          label="Due"
          name="due"
          type="date"
          value={draft.due ?? day()}
          required
        />
        <Input
          label="Snooze until"
          name="snoozeUntil"
          type="date"
          value={draft.snoozeUntil}
        />
      </div>
      <div className="pair">
        <Choose
          label="Status"
          name="status"
          options={["Open", "Waiting", "Done"]}
          value={draft.status ?? "Open"}
          required
        />
        <Choose
          label="Priority"
          name="priority"
          options={["Normal", "High"]}
          value={draft.priority ?? "Normal"}
          required
        />
      </div>
      <Owner w={w} value={draft.ownerId} />
    </Form>
  );
}
