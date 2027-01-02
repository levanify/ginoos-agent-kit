import { Cause, Effect, Exit } from "effect";
import { expect, test } from "vitest";
import { excelIn, excelOf, excelOfBase } from "./excel-effects.ts";
import { readExcel, writeBaseExcel, writeExcel } from "./excel.ts";
import { emptyBase } from "./model.ts";

test("a list of tables that is none rejects, and is not thrown at once", async () => {
  const written = writeExcel(emptyBase, JSON.parse("null"));
  await expect(written).rejects.toThrow(TypeError);
});
test("programs with Effect read and write the same, and a mistake of ours is a defect", async () => {
  const bytes = await Effect.runPromise(excelOfBase(emptyBase));
  expect(bytes).toEqual(await writeBaseExcel(emptyBase));
  expect(await Effect.runPromise(excelIn(bytes))).toEqual(await readExcel(bytes));
  const broke = await Effect.runPromiseExit(excelOf(emptyBase, JSON.parse("null")));
  expect(Exit.isFailure(broke) && Cause.hasDies(broke.cause)).toBe(true);
});
