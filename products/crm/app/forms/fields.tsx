import type { ReactNode } from "react";
import type { Kind, Row, Workspace } from "../../src/model.ts";
import { type Draft, singular } from "../names.ts";
import type { Choices } from "../model.ts";
import { tell } from "../store.ts";

/** What every form gets. What it says is sent on as it is, and the schema checks it. */
export interface FormProps<K extends Kind> {
  w: Workspace;
  record?: Row<K>;
  draft: Draft;
  choices: Choices;
  busy: boolean;
}

export const text = (form: FormData, name: string) =>
  String(form.get(name) ?? "");
/** An empty field takes the value away. */
export const orNull = (form: FormData, name: string) =>
  text(form, name) || null;

export function Form({
  kind,
  busy,
  read,
  children,
}: {
  kind: Kind;
  busy: boolean;
  read: (form: FormData) => Record<string, unknown>;
  children: ReactNode;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        tell({
          is: "submit",
          data: {
            name: text(form, "name"),
            notes: text(form, "notes"),
            ...read(form),
          },
          key: crypto.randomUUID(),
        });
      }}
    >
      {children}
      <button type="submit" disabled={busy} className="primary">
        Save {singular[kind]}
      </button>
    </form>
  );
}

export function Input({
  label,
  name,
  type = "text",
  value,
  required = false,
}: {
  label: string;
  name: string;
  type?: string;
  value?: string | number | null | undefined;
  required?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type={type}
        name={name}
        required={required}
        defaultValue={value ?? undefined}
        {...(type === "number" && { step: "0.01", min: 0 })}
      />
    </label>
  );
}
export function Notes({ value }: { value: string | undefined }) {
  return (
    <label>
      Notes
      <textarea rows={3} name="notes" defaultValue={value} />
    </label>
  );
}
export function Check({
  label,
  name,
  value = false,
}: {
  label: string;
  name: string;
  value?: boolean | undefined;
}) {
  return (
    <label className="check">
      <input type="checkbox" name={name} defaultChecked={value} />
      {label}
    </label>
  );
}

type Option = string | { id: string; name: string };
const optionsOf = (options: readonly Option[]) =>
  options.map((option) =>
    typeof option === "string" ? (
      <option key={option}>{option}</option>
    ) : (
      <option key={option.id} value={option.id}>
        {option.name}
      </option>
    ),
  );
export function Choose({
  label,
  name,
  options,
  value,
  required = false,
}: {
  label: string;
  name: string;
  options: readonly Option[];
  value?: string | null | undefined;
  required?: boolean;
}) {
  return (
    <label>
      {label}
      <select name={name} required={required} defaultValue={value ?? ""}>
        {!required && <option value="">None</option>}
        {optionsOf(options)}
      </select>
    </label>
  );
}
export function ChooseMany({
  label,
  name,
  options,
  value = [],
}: {
  label: string;
  name: string;
  options: readonly Option[];
  value?: string[] | undefined;
}) {
  return (
    <label>
      {label}
      <select name={name} multiple defaultValue={value}>
        {optionsOf(options)}
      </select>
    </label>
  );
}
/** Somebody who left can stay the owner, and cannot become one. */
export function Owner({
  w,
  value = w.me.id,
}: {
  w: Workspace;
  value?: string | undefined;
}) {
  const members = w.members.filter(
    (member) => !member.former || member.id === value,
  );
  return (
    <Choose
      label="Owner"
      name="ownerId"
      options={members}
      value={value}
      required
    />
  );
}
/** The people, companies and deals that a follow-up or an interaction is about. */
export function About({
  w,
  draft,
  deals,
}: {
  w: Workspace;
  draft: Draft;
  deals: boolean;
}) {
  return (
    <>
      <small>Hold Ctrl or ⌘ to select multiple links.</small>
      <ChooseMany
        label="People"
        name="personIds"
        options={w.people}
        value={draft.personIds}
      />
      <ChooseMany
        label="Companies"
        name="companyIds"
        options={w.companies}
        value={draft.companyIds}
      />
      {deals && (
        <ChooseMany
          label="Deals"
          name="dealIds"
          options={w.deals}
          value={draft.dealIds}
        />
      )}
    </>
  );
}
