import type { Connecting, Identity } from "@agent-access/client";
import type { Note, Summary, Version } from "../src/model.ts";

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
const organizations = element("organization", HTMLSelectElement);

const address = new URLSearchParams(location.search);
let organization = address.get("organization") ?? "";
let open: View | null = null;

async function call<Answer>(path: string, input?: object): Promise<Answer> {
  const response = await fetch(`/api/${path}`, {
    method: input ? "POST" : "GET",
    ...(input && { body: JSON.stringify(input) }),
  });
  if (response.status === 401) location.reload();
  const answer = await response.json();
  if (!response.ok) throw Error(answer.error.message);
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
  const { notes } = await call<{ notes: Summary[] }>(within("notes"));
  const items = notes.map(({ id, title }) => {
    const choose = button(title, () => show(id));
    choose.setAttribute("aria-current", String(id === open?.id));
    return item(choose);
  });
  element("notes", HTMLUListElement).replaceChildren(...items);
}
async function show(id: string) {
  const now = await call<View>(within(`notes/${id}/view`));
  open = now;
  history.replaceState(null, "", `?${new URLSearchParams({ organization, note: id })}`);
  title.value = now.title;
  body.value = now.body;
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
  await call(within(`notes/${id}/${what}`), { revision, ...input });
  await show(id);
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
editor.addEventListener("submit", (event) => {
  event.preventDefault();
  void run(() => write("edits", { title: title.value, body: body.value }));
});
void run(start);
