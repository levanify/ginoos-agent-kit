import { X } from "lucide-react";
import { useState } from "react";
import { lost, type Pipeline, type Workspace } from "../../src/client.ts";
import {
  Check,
  Choose,
  ChooseMany,
  Form,
  type FormProps,
  Input,
  Notes,
  orNull,
  Owner,
  text,
} from "./fields.tsx";

const pipelines = [
  "Sales",
  "Investment",
  "Fundraising",
] as const satisfies Pipeline[];
type Role = { personId: string; role: string };

export function DealForm({
  w,
  record,
  draft,
  busy,
  submit,
}: FormProps<"deals">) {
  const [pipeline, setPipeline] = useState<Pipeline>(draft.pipeline ?? "Sales");
  const [stage, setStage] = useState(draft.stage ?? w.pipelines[pipeline][0]);
  const [roles, setRoles] = useState<Role[]>(draft.roles ?? []);
  return (
    <Form
      kind="deals"
      busy={busy}
      submit={submit}
      read={(form) => ({
        companyId: text(form, "companyId"),
        pipeline,
        stage,
        amount: Math.round(Number(text(form, "amount")) * 100),
        currency: text(form, "currency"),
        closeDate: orNull(form, "closeDate"),
        source: text(form, "source"),
        reason: form.has("reason")
          ? text(form, "reason")
          : (draft.reason ?? ""),
        roles,
        ...(form.has("restrict") && { team: form.getAll("team") }),
        ownerId: text(form, "ownerId"),
        ...(record && { archived: form.has("archived") }),
      })}
    >
      <Input label="Title" name="name" value={draft.name} required />
      <Choose
        label="Company"
        name="companyId"
        options={w.companies}
        value={draft.companyId}
        required
      />
      <div className="pair">
        <label>
          Pipeline
          <select
            value={pipeline}
            disabled={!!record}
            onChange={(event) => {
              const chosen = pipelines.find(
                (each) => each === event.target.value,
              );
              if (!chosen) return;
              setPipeline(chosen);
              setStage(w.pipelines[chosen][0]);
            }}
          >
            {pipelines.map((each) => (
              <option key={each}>{each}</option>
            ))}
          </select>
        </label>
        <label>
          Stage
          <select
            value={stage}
            onChange={(event) => setStage(event.target.value)}
          >
            {w.pipelines[pipeline].map((each) => (
              <option key={each}>{each}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="pair">
        <Input
          label="Value"
          name="amount"
          type="number"
          value={(draft.amount ?? 0) / 100}
          required
        />
        <Choose
          label="Currency"
          name="currency"
          options={["USD", "EUR", "GBP", "CAD", "AUD", "CHF"]}
          value={draft.currency ?? "USD"}
          required
        />
      </div>
      <Input
        label="Expected close"
        name="closeDate"
        type="date"
        value={draft.closeDate}
      />
      <Input label="Source" name="source" value={draft.source} />
      {stage && lost.includes(stage) && (
        <Input label="Reason" name="reason" value={draft.reason} required />
      )}
      <Stakeholders w={w} roles={roles} change={setRoles} />
      {!record && (
        <>
          <Check label="Restrict to me and selected members" name="restrict" />
          <ChooseMany
            label="Additional members"
            name="team"
            options={w.members.filter((member) => !member.former)}
          />
        </>
      )}
      <Notes value={draft.notes} />
      <Owner w={w} value={draft.ownerId} />
      {record && (
        <Check label="Archived" name="archived" value={draft.archived} />
      )}
    </Form>
  );
}

function Stakeholders({
  w,
  roles,
  change,
}: {
  w: Workspace;
  roles: Role[];
  change: (roles: Role[]) => void;
}) {
  const set = (index: number, part: Partial<Role>) =>
    change(roles.map((role, i) => (i === index ? { ...role, ...part } : role)));
  return (
    <>
      {roles.map((role, index) => (
        // Rows have no id, and one that is typed in must keep its focus.
        <div key={index} className="pair">
          <label>
            Person
            <select
              required
              value={role.personId}
              onChange={(event) => set(index, { personId: event.target.value })}
            >
              <option value="">Select</option>
              {w.people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Role
            <input
              required
              value={role.role}
              onChange={(event) => set(index, { role: event.target.value })}
            />
          </label>
          <button
            type="button"
            aria-label="Remove role"
            onClick={() => change(roles.filter((_, i) => i !== index))}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="outline"
        onClick={() => change([...roles, { personId: "", role: "" }])}
      >
        + Stakeholder
      </button>
    </>
  );
}
