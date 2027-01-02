/** The notes and the versions of the film. */
import { $, button, node, timecode } from "./dom.ts";
import { type Model, mayEdit, type Tell } from "./state.ts";

export function drawNotes(model: Model, tell: Tell) {
  const comments = model.opened?.comments ?? [];
  $("count").textContent = String(comments.filter((c) => !c.resolved).length || "");
  $("discussion").replaceChildren(
    ...comments.map(({ id: comment, author, revision, resolved, body, at }) => {
      const el = node("div", undefined, "note");
      el.append(
        node("small", author + " · r" + revision + (resolved ? " · Resolved" : "")),
        node("p", body),
        button(timecode(at), () => tell({ is: "sought", time: at })),
      );
      const resolve = () =>
        tell({ is: "ask", ask: { is: "resolve", comment, resolved: !resolved } });
      if (mayEdit(model)) el.append(button(resolved ? "Reopen" : "Resolve", resolve));
      return el;
    }),
  );
}
export function drawHistory(model: Model, tell: Tell) {
  const latest = model.opened?.project.revision;
  $("history").replaceChildren(
    ...model.versions.map(({ revision, author, updated }) => {
      const el = node("div", undefined, "note");
      el.append(
        node("b", "r" + revision + " · " + author),
        node("p", new Date(updated).toLocaleString()),
      );
      const restore = () => tell({ is: "ask", ask: { is: "restore", from: revision } });
      if (mayEdit(model) && revision !== latest)
        el.append(button("Restore as new revision", restore));
      return el;
    }),
  );
}
