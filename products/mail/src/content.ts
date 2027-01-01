// What a mail may contain, in both directions. HTML of a mail is hostile, and so are the names of its files.

import { Result } from "effect";
import sanitize from "sanitize-html";
import { filesTooLarge, type Refused, wrongFile } from "./failures.ts";
import { type Draft, mediaType } from "./inputs.ts";

export function safe(html: string) {
  return sanitize(html, {
    allowedTags: [
      "p",
      "div",
      "br",
      "b",
      "i",
      "strong",
      "em",
      "ul",
      "ol",
      "li",
      "blockquote",
      "a",
      "span",
      "hr",
      "table",
      "tbody",
      "thead",
      "tr",
      "td",
      "th",
      "h1",
      "h2",
      "h3",
      "h4",
      "code",
      "pre",
      "u",
      "s",
      "img",
    ],
    allowedAttributes: { a: ["href", "rel", "target"], img: ["alt", "src"] },
    allowedSchemes: ["https", "http", "mailto"],
    allowProtocolRelative: false,
    allowedSchemesByTag: { img: ["cid"] },
    transformTags: {
      a: sanitize.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer nofollow" }),
    },
    exclusiveFilter: (frame) =>
      frame.tag === "img" && !/^cid:[a-z0-9._@+-]+$/i.test(frame.attribs.src || ""),
  });
}
export function escapeText(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\n", "<br>");
}
export const plain = (html: string) =>
  sanitize(html.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n"), {
    allowedTags: [],
    allowedAttributes: {},
  })
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
const words = (named: unknown) => (typeof named === "string" ? named : "");
/** A sender may name any type for a file, or none, and a draft accepts only a real one. */
export function typeOf(named: unknown) {
  const type = words(named).split(";")[0]?.trim() ?? "";
  return mediaType.test(type) ? type : "application/octet-stream";
}
/** The same for its name. */
export function nameOf(named: unknown) {
  const name = words(named)
    .replace(/\p{Cc}+/gu, " ")
    .trim()
    .slice(0, 255);
  return ["", ".", ".."].includes(name) ? "Attachment" : name;
}
/** Whether the files of a draft are what they say they are, and small enough. */
export function checkFiles({ files }: Pick<Draft, "files">): Result.Result<void, Refused> {
  const isWhole = ({ data, size }: Draft["files"][number]) =>
    /^[a-z0-9+/]*={0,2}$/i.test(data) && Buffer.from(data, "base64").length === size;
  if (!files.every(isWhole)) return Result.fail(wrongFile());
  const size = files.reduce((sum, f) => sum + f.size, 0);
  return size > 25_000_000 ? Result.fail(filesTooLarge()) : Result.void;
}
