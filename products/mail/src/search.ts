// Which messages a search finds, and in which order.
import type { Search } from "./inputs.ts";
import type { Message } from "./types.ts";

const contains = (hay: string, needle?: string) =>
  !needle || hay.toLowerCase().includes(needle.toLowerCase());
export const wanted = (q: Search) => (m: Message) => {
  const sender = [m.from.name, m.from.email].join(" "),
    to = [...m.to, ...m.cc, ...m.bcc].map((x) => [x.email, x.name].join(" ")).join(" ");
  return (
    (!q.folder ||
      q.folder === "all" ||
      (q.folder === "starred" ? m.starred : m.folder === q.folder)) &&
    (!q.tag || m.tags.includes(q.tag)) &&
    (!q.unread || m.unread) &&
    (!q.files || m.hasFiles) &&
    (!q.after || m.date >= q.after) &&
    (!q.before || m.date < q.before) &&
    contains(sender, q.from) &&
    contains(to, q.to) &&
    contains(m.subject, q.subject) &&
    contains([sender, to, m.subject, m.preview].join(" "), q.q)
  );
};
/** The newest has the greatest. Two messages never have the same. */
export const orderOf = (m: Message) =>
  [String(m.date).padStart(16, "0"), m.accountId, m.id].join(":");
/** Whether a sample message has this text anywhere. A provider searches the others itself. */
export const mentions = (m: Message & { readonly text?: string | undefined }, term: string) =>
  [m.text ?? "", m.subject, m.from.email, m.from.name, ...m.to.map((t) => t.email)]
    .join(" ")
    .toLowerCase()
    .includes(term.toLowerCase());
