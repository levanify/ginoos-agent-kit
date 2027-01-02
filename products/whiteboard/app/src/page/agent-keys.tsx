import type { ReactNode } from "react";
import { AgentKeys as Keys } from "./parts.ts";
import { Resource, useResource } from "./resource.ts";
import { ask, connecting } from "./server.ts";

const mine = new Resource(() => ask("GET", "/api/connecting", connecting));
export function AgentKeys({ close }: { readonly close: () => void }): ReactNode {
  const { value, error } = useResource(mine);
  return <Keys name="agent-whiteboard" server={value} error={error} close={close} />;
}
