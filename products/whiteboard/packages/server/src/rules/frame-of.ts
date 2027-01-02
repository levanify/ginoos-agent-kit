import type { BoardReader, Frame } from "@agent-whiteboard/engine";

/** The frame with this ID, which may be any text that somebody sent. */
export function frameOf({ frames }: BoardReader, id: string): Frame | undefined {
  const all: ReadonlyMap<string, Frame> = frames;
  return all.get(id);
}
