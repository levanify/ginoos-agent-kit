import { useState } from "react";
import { channels } from "../../src/model.ts";
import { day } from "../../src/today.ts";
import { tell } from "../store.ts";
import {
  About,
  Check,
  Choose,
  Form,
  type FormProps,
  Input,
  Notes,
  Owner,
  text,
} from "./fields.tsx";

/** What a field for a local time shows: the minute, without seconds and zone. */
const localMinute = (time: Date) =>
  new Date(time.getTime() - time.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);

export function InteractionForm({
  w,
  record,
  draft,
  choices: { followsUp },
  busy,
}: FormProps<"interactions">) {
  const [minute] = useState(() =>
    localMinute(record ? new Date(record.occurredAt) : new Date()),
  );
  return (
    <Form
      kind="interactions"
      busy={busy}
      read={(form) => {
        const occurredAt = text(form, "occurredAt");
        return {
          channel: text(form, "channel"),
          // An edit of the notes keeps the seconds and the zone that the time came with.
          occurredAt:
            record && occurredAt === minute
              ? record.occurredAt
              : new Date(occurredAt).toISOString(),
          personIds: form.getAll("personIds"),
          companyIds: form.getAll("companyIds"),
          ...(!record && {
            dealIds: form.getAll("dealIds"),
            private: form.has("private"),
          }),
          ...(followsUp && {
            followUp: {
              name: text(form, "next"),
              due: text(form, "due"),
              ownerId: text(form, "ownerId"),
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            },
          }),
        };
      }}
    >
      <Input label="Title" name="name" value={draft.name} required />
      <div className="pair">
        <Choose
          label="Channel"
          name="channel"
          options={channels}
          value={draft.channel ?? "Meeting"}
          required
        />
        <Input
          label="When"
          name="occurredAt"
          type="datetime-local"
          value={minute}
          required
        />
      </div>
      <About w={w} draft={draft} deals={!record} />
      {!record && (
        <Check label="Private to me" name="private" value={draft.private} />
      )}
      <Notes value={draft.notes} />
      {!record && (
        <label className="check">
          <input
            type="checkbox"
            checked={followsUp}
            onChange={(event) =>
              tell({
                is: "change form",
                choices: { followsUp: event.target.checked },
              })
            }
          />
          Create a follow-up
        </label>
      )}
      {followsUp && (
        <>
          <Input label="Next action" name="next" required />
          <Input label="Due" name="due" type="date" value={day(1)} required />
          <Owner w={w} />
        </>
      )}
    </Form>
  );
}
