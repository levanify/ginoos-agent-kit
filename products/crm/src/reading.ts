/** Reads what somebody sent, and says what is wrong with it. */
import { explain, type Problem, reading } from "@miso-agent-stack/product/effect/schema";
import { Result, Schema } from "effect";
import { Invalid } from "./errors.ts";

/** The first problems, each with the field that it is about. */
export const wrong = (problems: readonly Problem[]): Invalid =>
  new Invalid({
    message: problems
      .slice(0, 4)
      .map(({ path, message }) => `${path.join(".")} ${message}`)
      .join(", "),
  });
export const read = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  input: unknown,
): Result.Result<S["Type"], Invalid> =>
  Result.mapError(Schema.decodeUnknownResult(schema, reading)(input), (error) =>
    wrong(explain(error)),
  );
