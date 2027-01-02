/** Answers that are files, and requests that bring one. */
import { Effect } from "effect";
import * as files from "../actions/page/files.ts";
import { body, json, on, part, Sent } from "./answers.ts";
import { Person } from "./doors.ts";
import { drawn } from "./page-routes.ts";

export const takeRoute = on(
  "POST",
  "/api/boards/:id/file",
  Effect.fnUntraced(function* (ask) {
    const person = yield* Person,
      wanted = yield* body(files.wanted),
      { bytes, type, name, leftOut } = yield* files.take(person, part(ask, "id"), wanted);
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...drawn(type),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        "X-Left-Out": encodeURIComponent(JSON.stringify(leftOut)),
      },
    });
  }),
);
export const openRoute = on(
  "POST",
  "/api/board-files",
  Effect.fnUntraced(function* ({ query: { beside, organization } }) {
    const person = yield* Person,
      { text } = yield* Sent,
      made = yield* files.open(person, text, { beside, organization });
    return json(made);
  }),
);
export const nothingHere = () =>
  new Response("404 Not Found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=UTF-8" },
  });
export const fontRoute = on(
  "GET",
  "/fonts/:file",
  Effect.fnUntraced(function* (ask) {
    const file = part(ask, "file"),
      font = yield* files.font(file);
    if (font === undefined) return nothingHere();
    return new Response(font, {
      headers: {
        "Content-Type": file.endsWith(".otf") ? "font/otf" : "font/ttf",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  }),
);
