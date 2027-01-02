import { dated, phrase } from "@agent-whiteboard/react";
import { partsWith } from "@miso-agent-stack/controls";
import { begin, update } from "./action-model.ts";
import { useModel } from "./model.ts";
import { messageOf } from "./resource.ts";

export { Form, openDialog, Wrong } from "@miso-agent-stack/controls";

/** Runs one action at a time and keeps what went wrong. */
export function useAction() {
  const [state, change] = useModel(begin, update);
  const run = async (asked: () => Promise<unknown>): Promise<void> => {
    for (const { work } of change({ _tag: "Asked", work: asked }))
      try {
        await work();
        change({ _tag: "Done" });
      } catch (error) {
        change({ _tag: "Failed", error: messageOf(error) });
      }
  };
  return { ...state, run };
}
export const { AgentKeys, CopyField, Dialog, Mishap } = partsWith(() => ({
  close: phrase("Close"),
  copy: phrase("Copy"),
  copied: phrase("Copied"),
  broken: {
    title: phrase("Something went wrong"),
    about: phrase("This page stopped working. What was saved is still there."),
    again: phrase("Load it again"),
  },
  agents: {
    title: phrase("Agents"),
    about: phrase(
      "An agent that you connect can open the same boards as you. It cannot share or delete them.",
    ),
    address: phrase("Address for other agents"),
    signsIn: phrase("The agent then asks you to sign in and to choose what it may do."),
    key: phrase("Key"),
    mine: phrase("See and remove your agents"),
  },
}));
export const when = (at: string): string => dated(at, { dateStyle: "medium", timeStyle: "short" });
export const clock = (at: string): string => dated(at, { timeStyle: "short" });
export const day = (at: string): string => dated(at, { dateStyle: "medium" });
