// Runs after the script of @miso-agent-stack/product/page, which defines boot, data, edit, change, draw, watch and so on.
let shown;
const read = () => data("view_note", { note: shown.id });
const refresh = async () => display(await read());

function display(now) {
  shown = now;
  heading.textContent = now.title;
  const parts = [node("pre", now.body || "Nothing in it yet.")];
  if (now.writable) {
    const text = draft("Add to it");
    const add = async () => {
      if (!text.value.trim()) return;
      // `edit` gives it a changeId, so the same text sent again after a lost answer is added once.
      await edit("add_to_note", { note: now.id, text: text.value }, read);
      dirty = false;
      await refresh();
    };
    text.onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) run(add);
    };
    parts.push(row(text, button("Add", add, "main")));
    if (now.revision > 1) {
      const undo = async () => {
        const given = { note: now.id, revision: now.revision, from: now.revision - 1 };
        await change("restore_note", given, read);
        await refresh();
      };
      parts.push(row(button("Undo the last change", undo)));
    }
  }
  draw(...parts);
  say(`Revision ${now.revision} · ${now.history[0].author}`);
}

boot(async (text) => {
  shown = JSON.parse(text);
  await refresh();
  watch(read, (now) => {
    if (blank || stale || now.revision !== shown.revision || now.writable !== shown.writable)
      display(now);
  });
}, refresh);
