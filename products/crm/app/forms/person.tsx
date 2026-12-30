import {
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

export function PersonForm({
  w,
  record,
  draft,
  busy,
  submit,
}: FormProps<"people">) {
  return (
    <Form
      kind="people"
      busy={busy}
      submit={submit}
      read={(form) => ({
        email: orNull(form, "email"),
        phone: text(form, "phone"),
        title: text(form, "title"),
        companyId: orNull(form, "companyId"),
        ownerId: text(form, "ownerId"),
        ...(record && { archived: form.has("archived") }),
      })}
    >
      <Input label="Full name" name="name" value={draft.name} required />
      <div className="pair">
        <Input label="Email" name="email" type="email" value={draft.email} />
        <Input label="Phone" name="phone" type="tel" value={draft.phone} />
      </div>
      <Input label="Job title" name="title" value={draft.title} />
      <Choose
        label="Company"
        name="companyId"
        options={w.companies}
        value={draft.companyId}
      />
      <Notes value={draft.notes} />
      <Owner w={w} value={draft.ownerId} />
      {record && (
        <Check label="Archived" name="archived" value={draft.archived} />
      )}
    </Form>
  );
}
