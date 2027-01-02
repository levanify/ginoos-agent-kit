import { fontFiles } from "./font-files.data.ts";
import { looksMono, looksNarrow, looksSerif, sameWidths, similarLook } from "./stand-ins.data.ts";

export interface StandIn {
  readonly asked: string;
  readonly family: string;
  readonly match: "itself" | "same_widths" | "similar";
}
export function standInFor(asked: string): StandIn {
  const name = asked.trim().toLowerCase(),
    shipped = fontFiles.find((f) => f.family.toLowerCase() === name)?.family,
    same = sameWidths.get(name);
  if (shipped !== undefined) return { asked, family: shipped, match: "itself" };
  if (same !== undefined) return { asked, family: same, match: "same_widths" };
  return {
    asked,
    family:
      similarLook.get(name) ??
      (looksNarrow.test(name)
        ? "Liberation Sans condensed"
        : looksMono.test(name)
          ? "Liberation Mono"
          : looksSerif.test(name)
            ? "Liberation Serif"
            : "Liberation Sans"),
    match: "similar",
  };
}
