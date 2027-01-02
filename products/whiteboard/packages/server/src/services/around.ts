import { Layer } from "effect";
import { meetingNewsLayer } from "./meeting-news.ts";
import { meetingsLayer } from "./meetings.ts";
import { previewsLayer } from "./previews.ts";
import { privateNotesLayer } from "./private-notes.ts";
import { seenCommentsLayer } from "./seen-comments.ts";
import { shelfLayer } from "./shelf.ts";
import { savedTemplatesLayer } from "./templates.ts";
import { versionsLayer } from "./versions.ts";

/** What people keep about boards, and what they do together on one. */
export const aroundLayer = Layer.mergeAll(
  meetingsLayer,
  privateNotesLayer,
  previewsLayer,
  savedTemplatesLayer,
  seenCommentsLayer,
  shelfLayer,
  versionsLayer,
).pipe(Layer.provideMerge(meetingNewsLayer));
