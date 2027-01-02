import type { FileHost, FileView } from "@agent-whiteboard/engine";
import { useSyncExternalStore } from "react";

export const useFile = <Reader>(host: FileHost<Reader>): FileView<Reader> =>
  useSyncExternalStore(host.subscribe, host.view);
export const useRead = <Reader, Value>(
  host: FileHost<Reader>,
  read: (file: FileView<Reader>) => Value,
): Value => read(useFile(host));
