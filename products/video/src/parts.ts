/** What several actions take, answer or can end in. */
import { reply } from "@miso-agent-stack/product/effect";
import { Schema } from "effect";
import { revision, videoId } from "./cut.ts";
import { Invalid, NotAllowed, NotFound, RevisionChanged } from "./errors.ts";

export const id = { video: videoId };
/** A write names the revision it was made for. After any other edit it is refused, so a repeat cannot double it. */
export const target = { ...id, revision };
/** Lets a connection send the same write again after a lost answer. */
export const operationKey = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(128),
);
export const retried = { operationKey: Schema.optionalKey(operationKey) };
export const least = (n: number) => Schema.Finite.check(Schema.isGreaterThanOrEqualTo(n));
export const between = (from: number, to: number) =>
  least(from).check(Schema.isLessThanOrEqualTo(to));

/** What opening a project can end in, and what a change of it can. */
export const opens = [NotFound, NotAllowed] as const;
export const saves = [...opens, Invalid, RevisionChanged] as const;

/** The picture is a part of its own over MCP, and a field over HTTP. A model reads the rest as text. */
export const picture = <A extends object>(data: A, image: string) =>
  reply(
    { ...data, image },
    {
      structured: data,
      content: [
        { type: "text", text: JSON.stringify(data) },
        { type: "image", mimeType: "image/jpeg", data: image },
      ],
    },
  );
