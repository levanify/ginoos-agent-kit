import { change, read } from "./api.ts";
import { $, button, node, timecode } from "./dom.ts";
import { seek } from "./player.ts";
import { cut, mayEdit, opened, state } from "./state.ts";

export function drawNotes() {
  const { comments, project } = opened();
  $("count").textContent = String(comments.filter((c) => !c.resolved).length || "");
  $("discussion").replaceChildren(
    ...comments.map(({ id: comment, author, revision, resolved, body, at }) => {
      const el = node("div", undefined, "note");
      el.append(
        node("small", author + " · r" + revision + (resolved ? " · Resolved" : "")),
        node("p", body),
        button(timecode(at), () => seek(at)),
      );
      if (mayEdit())
        el.append(
          button(resolved ? "Reopen" : "Resolve", async () => {
            await change(project.id, "/resolve", { comment, resolved: !resolved });
            await refreshNotes();
          }),
        );
      return el;
    }),
  );
}
export async function refreshNotes() {
  const { id } = cut();
  const { comments } = await read(id, "/comments");
  if (state.opened?.project.id !== id) return;
  state.opened.comments = comments;
  drawNotes();
}
export async function drawHistory(restore: (revision: number) => unknown) {
  if (!state.opened) return;
  const { id } = cut();
  const { versions } = await read(id, "/history");
  if (state.opened?.project.id !== id) return;
  $("history").replaceChildren(
    ...versions.map(({ revision, author, updated }) => {
      const el = node("div", undefined, "note");
      el.append(node("b", "r" + revision + " · " + author), node("p", new Date(updated).toLocaleString()));
      if (mayEdit() && revision !== cut().revision)
        el.append(button("Restore as new revision", () => restore(revision)));
      return el;
    }),
  );
}
