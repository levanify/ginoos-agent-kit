import type { Account, Address, Detail, Draft } from "../src/types.ts";
import { addresses } from "./words.ts";
export type ComposeState = { account: Account; kind: Draft["kind"]; original?: Detail };
function recipients(a: Account, m: Detail, all: boolean) {
  const own = new Set(a.aliases.map((s) => s.toLowerCase()));
  const filter = (items: Address[]) =>
    items.filter((x) => {
      const email = x.email.toLowerCase();
      if (!x.email || own.has(email)) return false;
      own.add(email);
      return true;
    });
  const direct = m.replyTo.length ? m.replyTo : [m.from];
  const to = filter(direct);
  if (all || !to.length) to.push(...filter(m.to));
  return { to, cc: all ? filter(m.cc) : [] };
}
/** What the fields hold when the composer opens. */
export function beginning({ account: a, kind, original: m }: ComposeState) {
  const signature = a.signature ? "\n\n" + a.signature : "";
  if (!m)
    return {
      from: a.email,
      to: [],
      cc: [],
      bcc: [],
      subject: "",
      files: [],
      html: "",
      text: signature,
    };
  if (m.draftId) {
    const sender = m.from.email.toLowerCase();
    return { ...m, from: a.aliases.find((x) => x.toLowerCase() === sender) ?? a.email };
  }
  const common = { from: a.email, bcc: [], html: "" };
  if (kind !== "forward")
    return {
      ...common,
      ...recipients(a, m, kind === "replyAll"),
      subject: /^re:/i.test(m.subject) ? m.subject : "Re: " + m.subject,
      files: [],
      text: signature,
    };
  const header = [
    "---------- Forwarded message ----------",
    "From: " + m.from.email,
    "Date: " + new Date(m.date).toLocaleString(),
    "Subject: " + m.subject,
    "To: " + addresses(m.to),
  ].join("\n");
  return {
    ...common,
    to: [],
    cc: [],
    subject: "Fwd: " + m.subject,
    files: m.files,
    text: signature + "\n\n" + header + "\n\n" + m.text,
  };
}
