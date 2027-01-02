/** The brain beside a conversation, in Kit and in chat apps: search, open and what is related. */
/** The names it uses without an import come from the bridge of `panelPage`, which stands before it in the page. */

type Asked = Record<string, unknown>;
interface Shown {
  action: "search" | "open" | "related";
  query: Asked;
}

let current: Shown | undefined;
async function go(action: Shown["action"], asked: Asked) {
  const query = { ...asked, brain: brainId || asked["brain"] || args["brain"] };
  const content = await tool(action, query);
  current = { action, query };
  show(content);
}
const first = (): Shown => ({
  action: args["id"] ? "open" : args["from"] ? "related" : "search",
  query: args,
});
function show(content: string) {
  const words = current?.query["query"];
  const q = input("Search sources", typeof words === "string" ? words : "");
  const search = () => go("search", { query: q.value, history: true });
  q.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) void run(search);
  });
  draw(
    row(
      q,
      button("Search", search, "main"),
      button("Related", () => go("related", { from: q.value })),
    ),
    answer(content, /\b[scek]_[a-f0-9]{16}(?:#\d+)?\b/g, (id) => [
      link("Open", id, () => go("open", { id })),
      ...(id.startsWith("e_") ? [link("Related", id, () => go("related", { from: id }))] : []),
    ]),
  );
  say("Shared evidence · Verify the source before relying on it.");
  if (current?.action === "open")
    context({ product: "brain", brain: brainId, id: current.query["id"] });
}
boot(
  (content) => {
    current = first();
    show(content);
  },
  () => {
    const { action, query } = current ?? first();
    return go(action, query);
  },
  () => {
    show("");
  },
);
