let current;
async function open(action, query) {
  query = { ...query, brain: brainId || query.brain || args.brain };
  const content = await tool("brain_" + action, query);
  current = { action, query };
  show(content);
}
const asked = () => ({
  action: args.id ? "open" : args.from ? "related" : "search",
  query: args,
});
function show(content) {
  const q = input("Search sources", current?.query.query ?? "");
  const search = () => open("search", { query: q.value, history: true });
  q.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) run(search);
  };
  const refs = node("div", null, "links");
  const ids = new Set(content.match(/\b[scek]_[a-f0-9]{16}(?:#\d+)?\b/g) ?? []);
  for (const id of Array.from(ids).slice(0, 50)) {
    refs.append(button("Open " + id, () => open("open", { id })));
    if (id.startsWith("e_"))
      refs.append(
        button("Related to " + id, () => open("related", { from: id })),
      );
  }
  draw(
    row(
      q,
      button("Search", search, "main"),
      button("Related", () => open("related", { from: q.value })),
    ),
    refs,
    node("pre", content),
  );
  say("Shared evidence · Verify the source before relying on it.");
  if (current?.action === "open")
    context({ product: "brain", brain: brainId, id: current.query.id });
}
boot(
  (content) => {
    current = asked();
    show(content);
  },
  () => {
    const { action, query } = current ?? asked();
    return open(action, query);
  },
  () => show(""),
);
