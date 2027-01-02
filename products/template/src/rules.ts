/** The rules of a note, as plain functions. */
import { Invalid } from "@miso-agent-stack/product/effect";
import { Result, Schema } from "effect";
import { Body, type Content } from "./model.ts";

/** The same for every way to write a word: capitals and accents make no difference. */
export const fold = (text: string): string =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().toLowerCase();

const fits = Schema.is(Body);
/** Adds lines at the end, whatever was written there since. */
export function append(now: Content, text: string): Result.Result<Content, Invalid> {
  const body = now.body ? `${now.body}\n${text}` : text;
  return fits(body)
    ? Result.succeed({ ...now, body })
    : Result.fail(
        new Invalid({ message: "The note would be too long.", next: "Start another one." }),
      );
}
