import { parse } from "csv-parse/sync";
import { z } from "zod";
import { refuse } from "./errors.ts";
import type { Records } from "./records.ts";
import { type Preview, type Row, schemas } from "./schema.ts";

const request = z.strictObject({
  csv: z.string().max(500000),
  commit: z.boolean(),
});
function rowsOf(csv: string): string[][] {
  try {
    return parse(csv, { trim: true, skip_empty_lines: true, bom: true });
  } catch {
    refuse("invalid", "Malformed CSV");
  }
}

/** Says what each row would become, and with `commit` adds the new ones. */
export function importPeople(records: Records, data: unknown): Preview {
  const { csv, commit } = request.parse(data);
  const [header, ...lines] = rowsOf(csv);
  if (
    header?.length !== 3 ||
    header.join(",") !== "name,email,company" ||
    lines.length > 1000
  )
    refuse("invalid", "Expected name,email,company and up to 1000 rows");
  const result: Preview = { rows: [], added: 0 };
  const emails = new Set(
    records.list("people").map((person) => person.email?.toLowerCase()),
  );
  const companies = records.list("companies");
  for (const cells of lines) {
    // The parser keeps the spaces inside quotes, and the schemas do not.
    const [name = "", email = "", company = ""] = cells.map((cell) =>
      cell.trim(),
    );
    const matches = companies.filter(
      (known) => known.name.toLowerCase() === company.toLowerCase(),
    );
    const status =
      !schemas.people.safeParse({ name, email }).success || company.length > 240
        ? "Invalid"
        : emails.has(email.toLowerCase())
          ? "Duplicate"
          : matches.length > 1
            ? "Ambiguous"
            : "New";
    result.rows.push({ name, email, company, result: status });
    if (status !== "New") continue;
    emails.add(email.toLowerCase());
    if (!commit) continue;
    let employer: Row<"companies"> | undefined = matches[0];
    if (company && !employer) {
      employer = records.save("companies", { name: company });
      companies.push(employer);
    }
    records.save("people", { name, email, companyId: employer?.id });
    result.added++;
  }
  return result;
}
