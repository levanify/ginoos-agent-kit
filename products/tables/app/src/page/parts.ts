import { say } from "@agent-tables/react";
import { partsWith } from "@miso-agent-stack/controls";

export { Form, Wrong } from "@miso-agent-stack/controls";
export { sayWhen as when, useAction } from "@agent-tables/react";

export const { AgentKeys, CopyField, Dialog, Mishap } = partsWith(() => ({
  close: say("Close"),
  copy: say("Copy"),
  copied: say("Copied"),
  broken: {
    title: say("Something went wrong"),
    about: say("This page stopped working. What was saved is still there."),
    again: say("Load it again"),
  },
  agents: {
    title: say("Agents"),
    about: say(
      "An agent that you connect can open the same bases as you. It cannot share or delete them.",
    ),
    address: say("Address for other agents"),
    signsIn: say("The agent then asks you to sign in and to choose what it may do."),
    key: say("Key"),
    mine: say("See and remove your agents"),
  },
}));
/** What was written in a box of a form. */
export function textIn(fields: FormData, name: string): string {
  const written = fields.get(name);
  return typeof written === "string" ? written : "";
}
