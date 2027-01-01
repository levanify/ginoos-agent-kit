/** Draws the state, tells it what happened, and does what it asks for. The decisions are in `state.ts`. */
import type { Note } from "../src/model.ts";
import {
  empty,
  isNewer,
  type Me,
  type Message,
  type Model,
  type Problem,
  shown,
  update,
  type View,
  type Wanted,
} from "./state.ts";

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
let model = empty(address.get("organization") ?? "");
function tell(message: Message) {
  const before = model;
  const [next, allWanted] = update(model, message);
  model = next;
  draw(model, before);
  for (const wanted of allWanted) void perform(wanted);
}

/** What every refusal says. */
interface Refusal {
  readonly error: { readonly message: string; readonly code: string };
}
/** In milliseconds, for a question and the whole of its answer. */
const LONGEST = 60_000;
const late = (error: unknown): never => {
  throw error instanceof DOMException && error.name === "TimeoutError"
    ? Error("The server did not answer. Try again.")
    : error;
};
async function call<Answer>(path: string, input?: object): Promise<Answer> {
  const response = await fetch(`/api/${path}`, {
    method: input ? "POST" : "GET",
    signal: AbortSignal.timeout(LONGEST),
    ...(input && { body: JSON.stringify(input) }),
  }).catch(late);
  const answer: unknown = await response.json().catch(late);
  if (!response.ok) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server writes every refusal like this
    const { error } = answer as Refusal;
    throw Error(error.message, { cause: error.code });
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server made it with the schema of the action
  return answer as Answer;
}
const within = (path: string) => `${encodeURIComponent(model.organization)}/${path}`;
const problemOf = (error: unknown): Problem =>
  error instanceof Error
    ? { message: error.message, code: error.cause }
    : { message: String(error) };

async function perform(wanted: Wanted) {
  try {
    await done(wanted);
  } catch (error) {
    tell({ is: "failed", wanted, problem: problemOf(error) });
  }
}
async function done(wanted: Wanted) {
  switch (wanted.do) {
    case "list": {
      const { text, after } = wanted;
      const found = await call<Model["found"]>(
        within(`notes?${new URLSearchParams({ text, after })}`),
      );
      return tell({ is: "listed", wanted, found });
    }
    case "view": {
      const view = await call<View>(within(`notes/${wanted.id}/view`));
      return tell({ is: "viewed", view, isNew: wanted.isNew ?? false });
    }
    case "create": {
      const { id } = await call<Note>(within("notes"), { changeId: wanted.changeId });
      return tell({ is: "created", id });
    }
    case "write": {
      const { id, what, input } = wanted;
      return tell({
        is: "written",
        wanted,
        saved: await call<Note>(within(`notes/${id}/${what}`), input),
      });
    }
    case "address": {
      const { organization } = model;
      return history.replaceState(
        null,
        "",
        `?${new URLSearchParams({ organization, note: wanted.id })}`,
      );
    }
    case "select title":
      return title.select();
  }
}

function button(text: string, message: () => Message) {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = text;
  made.addEventListener("click", () => tell(message()));
  return made;
}
function item(...parts: (Node | string)[]) {
  const made = document.createElement("li");
  made.append(...parts);
  return made;
}

function draw(now: Model, before: Model) {
  if (now.status !== before.status) drawStatus(now.status);
  if (now.me && now.me !== before.me) drawMe(now.me, now.organization);
  if (
    now.found !== before.found ||
    now.drafts.size !== before.drafts.size ||
    now.open !== before.open
  )
    drawList(now);
  if (now.open && now.open !== before.open) drawOpen(now.open, now.organization);
  save.disabled = now.saving;
  newer.hidden = !isNewer(now);
  // Setting a field moves the cursor, also to the text that it has.
  const { title: name = "", body: text = "" } = shown(now) ?? {};
  if (title.value !== name) title.value = name;
  if (body.value !== text) body.value = text;
}
function drawStatus(now: Model["status"]) {
  status.textContent = typeof now === "string" ? now : now.message;
  if (typeof now === "string" || now.code !== "signed_out") return;
  const link = Object.assign(document.createElement("a"), { href: "/", target: "_blank" });
  link.textContent = "Sign in in another tab";
  status.replaceChildren("Your session ended. What you typed is still here. ", link);
}
function drawList({ found: { notes, next }, after, drafts, open }: Model) {
  newest.hidden = !after;
  older.hidden = next === null;
  const items = notes.map(({ id, title }) => {
    const choose = button(drafts.has(id) ? `${title} · not saved` : title, () => ({
      is: "chosen",
      id,
    }));
    choose.setAttribute("aria-current", String(id === open?.id));
    return item(choose);
  });
  element("notes", HTMLUListElement).replaceChildren(...items);
}
function drawOpen({ id, writable, revision: latest, history, ...now }: View, organization: string) {
  newer.querySelector("pre")?.replaceChildren(`${now.title}\n\n${now.body}`);
  title.readOnly = body.readOnly = !writable;
  save.hidden = !writable;
  const sharing = `/api/${encodeURIComponent(organization)}/notes/${id}/sharing`;
  if (share.getAttribute("src") !== sharing) share.setAttribute("src", sharing);
  const versions = history.map(({ revision, author, updated }) => {
    const text = `${revision} · ${author} · ${new Date(updated).toLocaleString()} `;
    const isOld = writable && revision < latest;
    const restore = button("Restore", () => ({ is: "restore", from: revision }));
    return item(text, ...(isOld ? [restore] : []));
  });
  element("history", HTMLOListElement).replaceChildren(...versions);
  editor.hidden = false;
}
function drawMe({ connecting, ...me }: Me, organization: string) {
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
}

organizations.addEventListener("change", () => {
  location.search = String(new URLSearchParams({ organization: organizations.value }));
});
element("new", HTMLButtonElement).addEventListener("click", () =>
  tell({ is: "create", changeId: crypto.randomUUID() }),
);
for (const field of [title, body])
  field.addEventListener("input", () =>
    tell({ is: "typed", title: title.value, body: body.value }),
  );
editor.addEventListener("submit", (event) => {
  event.preventDefault();
  tell({ is: "save" });
});
element("discard", HTMLButtonElement).addEventListener("click", () => tell({ is: "discarded" }));
search.addEventListener("input", () => tell({ is: "searched", text: search.value }));
newest.addEventListener("click", () => tell({ is: "moved", after: "" }));
older.addEventListener("click", () => tell({ is: "moved", after: model.found.next ?? "" }));
addEventListener("beforeunload", (event) => {
  if (model.drafts.size) event.preventDefault();
});
try {
  tell({ is: "started", me: await call<Me>("me"), id: address.get("note") });
} catch (error) {
  drawStatus(problemOf(error));
}
