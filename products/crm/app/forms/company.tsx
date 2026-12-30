import {
  Check,
  Form,
  type FormProps,
  Input,
  Notes,
  Owner,
  text,
} from "./fields.tsx";

export function CompanyForm({
  w,
  record,
  draft,
  busy,
  submit,
}: FormProps<"companies">) {
  return (
    <Form
      kind="companies"
      busy={busy}
      submit={submit}
      read={(form) => ({
        domain: text(form, "domain"),
        sector: text(form, "sector"),
        ownerId: text(form, "ownerId"),
        ...(record && { archived: form.has("archived") }),
      })}
    >
      <Input label="Company name" name="name" value={draft.name} required />
      <Input label="Domain" name="domain" value={draft.domain} />
      <Input label="Sector" name="sector" value={draft.sector} />
      <Notes value={draft.notes} />
      <Owner w={w} value={draft.ownerId} />
      {record && (
        <Check label="Archived" name="archived" value={draft.archived} />
      )}
    </Form>
  );
}
