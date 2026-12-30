/** For the page of a panel, in the browser. */

/** Kit writes it into the page. Without Kit there is none, and tools have their plain names. */
export const PREFIX_META = "agent-kit-tools";

/** The name by which this panel calls a tool of its product, wherever it is shown. */
export function toolName(plain: string, page: Pick<Document, "querySelector"> = document): string {
  const meta = page.querySelector(`meta[name="${PREFIX_META}"]`);
  return `${meta?.getAttribute("content") ?? ""}${plain}`;
}
