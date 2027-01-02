import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = readFileSync(new URL("./editor.css", import.meta.url), "utf8");
/** The colours at the top of the file, for a light and a dark page. */
const colours = new Map(
  [...css.matchAll(/--([\w-]+): light-dark\((#\w{6}), (#\w{6})\);/g)]
    // The first of each name counts. The later ones are for people who ask for stronger colours.
    .toReversed()
    .map(([, name = "", light = "", dark = ""]) => [name, [light, dark]] as const),
);
function brightness(colour: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const share = Number.parseInt(colour.slice(at, at + 2), 16) / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
function contrast(front: string, back: string): readonly [number, number] {
  const [a, b] = [colours.get(front), colours.get(back)];
  if (a === undefined || b === undefined) throw new Error(`No ${front} or ${back}`);
  const [light = 0, dark = 0] = [0, 1].map((theme) => {
    const both = [brightness(a[theme] ?? ""), brightness(b[theme] ?? "")];
    return (Math.max(...both) + 0.05) / (Math.min(...both) + 0.05);
  });
  return [light, dark];
}

const words = [
  ...["paper", "desk", "hover"].flatMap((back) =>
    ["ink", "ink-2", "ink-3"].map((front) => [front, back] as const),
  ),
  ["ink", "press"],
  ["accent", "paper"],
  ["accent", "desk"],
  ["accent", "accent-soft"],
  ["ink", "accent-soft"],
  ["ink-3", "accent-soft"],
  ["accent-ink", "accent"],
  ["bad", "paper"],
  ["bad", "bad-soft"],
  ["good", "good-soft"],
  ["warn", "warn-soft"],
] as const;
test.each(words)("%s can be read on %s, in light and in dark", (front, back) => {
  for (const ratio of contrast(front, back)) expect(ratio).toBeGreaterThanOrEqual(4.5);
});
test.each(["paper", "desk", "hover", "press", "accent-soft"])(
  "the ring of the focus shows on %s",
  (back) => {
    for (const ratio of contrast("accent", back)) expect(ratio).toBeGreaterThanOrEqual(3);
  },
);
