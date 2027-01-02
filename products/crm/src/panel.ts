import { panelPage } from "@miso-agent-stack/product/page";

/**
 * The record view that Kit opens. It runs in the page of `panelPage`, which calls the tools by the names that
 * they have where it is shown, asks again while somebody looks, and empties itself when access ends.
 */
const script = `
const field = (name, value) => row(node("b", name), node("span", value));
let lookup;
// A link from another product opens the view without the arguments of the tool, so the result has them too.
addEventListener("message", ({ source, data }) => {
  if (source === parent && data?.method === "ui/notifications/tool-result")
    lookup ??= data.params?.structuredContent?.lookup;
});
const read = () => data("get", lookup);
function show(record) {
  const { name, stage, status, due, amount, currency, email, domain, occurredAt, notes, version } = record;
  const value = amount === undefined ? undefined : amount / 100 + " " + currency;
  const when = occurredAt && new Date(occurredAt).toLocaleString();
  const fields = { Stage: stage, Status: status, Due: due, Value: value, Email: email, Domain: domain, When: when };
  draw(
    node("h2", name),
    ...Object.entries(fields).filter(([, each]) => each).map(([label, each]) => field(label, each)),
    ...(notes ? [node("pre", notes)] : []),
    node("small", "Version " + version),
  );
  say("");
}
const open = async () => show(await read());
boot(async () => {
  if (!lookup) throw Error("Open the record again.");
  await open();
  watch(read, show);
}, open);
`;
export const panel = panelPage("agent-crm", "CRM record", script);
