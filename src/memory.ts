/** The last tools of each connection, for when a product does not answer. A call always asks for live rights. */
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

const KEPT_MS = 300_000;
const MOST_LISTS = 500;
const MOST_EACH = 4 * 1024 * 1024;
const MOST_TOGETHER = 32 * 1024 * 1024;

export function createMemory() {
  const lists = new Map<string, { data: string; expires: number; size: number }>();
  const pending = new Map<string, symbol>();
  let bytes = 0;
  const keyOf = (connection: string, handle: string) => JSON.stringify([connection, handle]);
  function remove(key: string) {
    bytes -= lists.get(key)?.size ?? 0;
    lists.delete(key);
  }
  return {
    refresh(connection: string, handle: string, scopes: readonly string[]) {
      const key = keyOf(connection, handle);
      const token = Symbol();
      const scope = [...scopes].sort().join(",");
      pending.set(key, token);
      const isCurrent = () => pending.get(key) === token;
      return {
        finish(tools?: Tool[]) {
          if (!isCurrent()) return;
          pending.delete(key);
          if (!tools) return;
          remove(key);
          const data = JSON.stringify({ scope, tools });
          const size = Buffer.byteLength(data);
          if (size > MOST_EACH) return;
          lists.set(key, { data, size, expires: Date.now() + KEPT_MS });
          bytes += size;
          for (const oldest of lists.keys()) {
            if (lists.size <= MOST_LISTS && bytes <= MOST_TOGETHER) break;
            remove(oldest);
          }
        },
        fallback(): Tool[] | undefined {
          const entry = lists.get(key);
          if (!entry || entry.expires <= Date.now() || !isCurrent()) return;
          const saved = JSON.parse(entry.data) as { scope: string; tools: Tool[] };
          return saved.scope === scope ? saved.tools : undefined;
        },
      };
    },
    revoke(connection: string, handle: string) {
      const key = keyOf(connection, handle);
      pending.delete(key);
      remove(key);
    },
  };
}
export type Memory = ReturnType<typeof createMemory>;
