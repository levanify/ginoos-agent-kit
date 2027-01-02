import manifest from "../package.json" with { type: "json" };

/** What this product is called everywhere: in cookies, in MCP, on the page and in Miso Agent Stack. */
export const product = {
  handle: "notes",
  title: "Notes",
  port: 4700,
  version: manifest.version,
} as const;

/** What `@agent-access/client` has to know. */
export function projectAt(address: string) {
  const { origin } = new URL(address);
  return {
    project: product.handle,
    origin,
    resource: `${origin}/mcp`,
    scopes: ["read", "write"],
  } as const;
}
/** Where a person opens something in the browser. */
export const pageOf = (origin: string, organization: string, note: string) =>
  `${origin}/?${new URLSearchParams({ organization, note })}`;
