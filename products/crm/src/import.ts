/** Contacts from a table. It says what each line would become, and with `commit` adds the new ones. */
import { parse } from "csv-parse/sync";
import { Result, Schema } from "effect";
import { Invalid, type NotFound } from "./errors.ts";
import { Creates, type Preview, type Row } from "./model.ts";
import { read } from "./reading.ts";
import type { Records } from "./records.ts";

/** What HTTP takes. */
export const Sheet = Schema.Struct({
  csv: Schema.String.check(Schema.isMaxCodePoints(500000)),
  commit: Schema.Boolean,
});
export interface Lines {
  readonly lines: readonly (readonly string[])[];
  readonly commit: boolean;
}
const cellsOf = (csv: string): Result.Result<string[][], Invalid> =>
  Result.try({
    try: () => parse(csv, { trim: true, skip_empty_lines: true, bom: true }),
    catch: () => new Invalid({ message: "Malformed CSV" }),
  });

export const linesOf = (data: unknown): Result.Result<Lines, Invalid> =>
  Result.gen(function* () {
    const { csv, commit } = yield* read(Sheet, data);
    const [header, ...lines] = yield* cellsOf(csv);
    if (
      header?.length !== 3 ||
      header.join(",") !== "name,email,company" ||
      lines.length > 1000
    )
      return yield* Result.fail(
        new Invalid({
          message: "Expected name,email,company and up to 1000 rows",
        }),
      );
    return { lines, commit };
  });

export const importPeople = (
  records: Records,
  { lines, commit }: Lines,
): Result.Result<Preview, Invalid | NotFound> =>
  Result.gen(function* () {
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
      const isValid =
        Result.isSuccess(read(Creates.people, { name, email })) &&
        company.length <= 240;
      const status = !isValid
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
        employer = yield* records.save("companies", { name: company });
        companies.push(employer);
      }
      yield* records.save("people", { name, email, companyId: employer?.id });
      result.added++;
    }
    return result;
  });
