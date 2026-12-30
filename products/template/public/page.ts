import type { Connecting, Identity } from "@agent-access/client";
import type { Content, Note, Summary, Version } from "../src/model.ts";

type Me = Pick<Identity, "organizations"> & { connecting: Connecting };
type View = Note & { history: Version[]; writable: boolean };

function element<Kind extends HTMLElement>(id: string, kind: new () => Kind): Kind {
  const found = document.getElementById(id);
  if (found instanceof kind) return found;
  throw Error(`The page has no #${id}`);
}
const status = element("status", HTMLElement);
const editor = element("editor", HTMLFormElement);
const title = element("title", HTMLInputElement);
const body = element("body", HTMLTextAreaElement);
const save = element("save", HTMLButtonElement);
const share = element("share", HTMLElement);
const newer = element("newer", HTMLElement);
const search = element("search", HTMLInputElement);
const newest = element("newest", HTMLButtonElement);
const older = element("older", HTMLButtonElement);
const organizations = element("organization", HTMLSelectElement);

const address = new URLSearchParams(location.search);
let organization = address.get("organization") ?? "";
let open: View | undefined;
/** What was clicked last. Until its answer is there, `open` is still the one before. */
let chosen: string | undefined;
/** What was typed and is not saved, for each note, and the revision that it was typed into. */
const drafts = new Map<string, Content & { revision: number }>();
/** Where the part of the list begins that is shown. */
let after = "";

async function call<Answer>(path: string, input?: object): Promise<Answer> {
  const response = await fetch(`/api/${path}`, {
    method: input ? "POST" : "GET",
    ...(input && { body: JSON.stringify(input) }),
  });
  const answer = await response.json();
  if (!response.ok) throw Error(answer.error.message, { cause: answer.error.code });
  return answer;
}
const within = (path: string) => `${encodeURIComponent(organization)}/${path}`;

/** Does what somebody asked for, and says so if it did not work. What they typed stays. */
async function run(work: () => Promise<void>) {
  status.textContent = "";
  try {
    await work();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
    if (error instanceof Error && error.cause === "signed_out") {
      const link = Object.assign(document.createElement("a"), { href: "/", target: "_blank" });
      link.textContent = "Sign in in another tab";
      status.replaceChildren("Your session ended. What you typed is still here. ", link);
    }
  }
}
function button(text: string, work: () => Promise<void>) {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = text;
  made.addEventListener("click", () => void run(work));
  return made;
}
function item(...parts: (Node | string)[]) {
  const made = document.createElement("li");
  made.append(...parts);
  return made;
}

async function list() {
  const query = () => String(new URLSearchParams({ text: search.value, after }));
  const asked = query();
  const { notes, next } = await call<{ notes: Summary[]; next: string | null }>(within(`notes?${asked}`));
  if (asked !== query()) return;
  newest.hidden = !after;
  older.hidden = next === null;
  older.value = next ?? "";
  const items = notes.map(({ id, title }) => {
    const choose = button(drafts.has(id) ? `${title} · not saved` : title, () => show(id));
    choose.setAttribute("aria-current", String(id === open?.id));
    return item(choose);
  });
  element("notes", HTMLUListElement).replaceChildren(...items);
}
async function show(id: string) {
  chosen = id;
  let now: View;
  try {
    now = await call<View>(within(`notes/${id}/view`));
  } catch (error) {
    if (chosen === id) chosen = open?.id;
    throw error;
  }
  if (chosen !== id) return;
  open = now;
  const draft = drafts.get(id);
  newer.hidden = !draft || draft.revision === now.revision;
  newer.querySelector("pre")?.replaceChildren(`${now.title}\n\n${now.body}`);
  history.replaceState(null, "", `?${new URLSearchParams({ organization, note: id })}`);
  title.value = (draft ?? now).title;
  body.value = (draft ?? now).body;
  title.readOnly = body.readOnly = !now.writable;
  save.hidden = !now.writable;
  share.setAttribute("src", `/api/${within(`notes/${id}/sharing`)}`);
  const versions = now.history.map(({ revision, author, updated }) => {
    const text = `${revision} · ${author} · ${new Date(updated).toLocaleString()} `;
    const isOld = now.writable && revision < now.revision;
    const restore = button("Restore", () => write("restore", { from: revision }));
    return item(text, ...(isOld ? [restore] : []));
  });
  element("history", HTMLOListElement).replaceChildren(...versions);
  editor.hidden = false;
  await list();
}
async function write(what: "edits" | "restore", input: object) {
  if (!open) return;
  const { id, revision } = open;
  const sent = drafts.get(id);
  try {
    const saved = await call<Note>(within(`notes/${id}/${what}`), { revision, ...input });
    const draft = drafts.get(id);
    if (what === "edits" && draft === sent) drafts.delete(id);
    else if (what === "edits" && draft) draft.revision = saved.revision;
  } catch (error) {
    if (chosen === id && error instanceof Error && error.cause === "changed_since") await show(id);
    throw error;
  }
  await (chosen === id ? show(id) : list());
  status.textContent = "Saved";
}
/** Until it worked, trying again is the same change. */
let changeId = crypto.randomUUID();
async function create() {
  const { id } = await call<Note>(within("notes"), { changeId });
  changeId = crypto.randomUUID();
  await show(id);
  title.select();
}

async function start() {
  const { connecting, ...me } = await call<Me>("me");
  organization ||= me.organizations[0]?.id ?? "";
  organizations.append(
    ...me.organizations.map(({ id, name }) => new Option(name, id, false, id === organization)),
  );
  organizations.hidden = me.organizations.length < 2;
  element("address", HTMLElement).textContent = connecting.address;
  const key = element("key", HTMLElement);
  key.hidden = connecting.key === null;
  key.lastElementChild?.replaceChildren(connecting.key ?? "");
  const agents = element("agents", HTMLAnchorElement);
  agents.hidden = connecting.page === null;
  agents.href = connecting.page ?? "";
  const id = address.get("note");
  await (id ? show(id) : list());
}
organizations.addEventListener("change", () => {
  location.search = String(new URLSearchParams({ organization: organizations.value }));
});
element("new", HTMLButtonElement).addEventListener("click", () => void run(create));
for (const field of [title, body])
  field.addEventListener("input", () => {
    if (!open) return;
    const { revision } = drafts.get(open.id) ?? open;
    drafts.set(open.id, { title: title.value, body: body.value, revision });
  });
editor.addEventListener("submit", async (event) => {
  event.preventDefault();
  save.disabled = true;
  await run(() => write("edits", { title: title.value, body: body.value }));
  save.disabled = false;
});
element("discard", HTMLButtonElement).addEventListener("click", () => {
  if (!open) return;
  const { id } = open;
  drafts.delete(id);
  void run(() => show(id));
});
/** Lists from there on. */
function listFrom(start: string) {
  after = start;
  void run(list);
}
search.addEventListener("input", () => listFrom(""));
newest.addEventListener("click", () => listFrom(""));
older.addEventListener("click", () => listFrom(older.value));
addEventListener("beforeunload", (event) => {
  if (drafts.size) event.preventDefault();
});
void run(start);
