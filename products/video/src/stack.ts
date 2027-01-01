/** Where texts lie in the picture, so that none covers another. */
import type { Cut } from "./cut.ts";

export const escapeText = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

type Caption = Cut["subtitles"][number];
type Label = Extract<Cut["overlays"][number], { text: string }>;
type Text = Label & { isCaption: boolean };
const PLACES = { top: "flex-start", center: "center", bottom: "flex-end" };

const captionAs = ({ text, start, seconds }: Caption): Text => ({
  ...{ text, start, seconds, isCaption: true, color: "#ffffff" },
  ...{ position: "bottom", size: text.length > 85 ? 30 : 36 },
});
const areTogether = (a: Text, b: Text) =>
  a.start < b.start + b.seconds - 1e-6 && b.start < a.start + a.seconds - 1e-6;

/**
 * The rows of one place, from top to bottom, for each stretch of time in which some text is always there. The texts of
 * a row follow each other, so that a text keeps its height for as long as it is shown. Captions have the lowest row.
 */
function stacksOf(texts: Text[]): Text[][][] {
  const stretches: { end: number; texts: Set<Text> }[] = [];
  for (const text of texts.toSorted((a, b) => a.start - b.start)) {
    const last = stretches.at(-1);
    const end = text.start + text.seconds;
    if (last && text.start < last.end - 1e-6) {
      last.texts.add(text);
      last.end = Math.max(last.end, end);
    } else stretches.push({ end, texts: new Set([text]) });
  }
  return stretches.map((stretch) => {
    const rows: Text[][] = [];
    const captions: Text[] = [];
    for (const text of texts.filter((one) => stretch.texts.has(one))) {
      if (text.isCaption) captions.push(text);
      else {
        const free = rows.find((row) => !row.some((other) => areTogether(other, text)));
        if (free) free.push(text);
        else rows.push([text]);
      }
    }
    return captions.length ? [...rows, captions] : rows;
  });
}

/** Gives each label and caption its place in the picture, and none covers another. Asks for the `aside` of one of them. */
export function stack(labels: readonly Label[], captions: readonly Caption[]) {
  const known = new Map<Label | Caption, Text>([
    ...labels.map((label) => [label, { ...label, isCaption: false }] as const),
    ...captions.map((caption) => [caption, captionAs(caption)] as const),
  ]);
  const stacks = Object.keys(PLACES).flatMap((place) =>
    stacksOf([...known.values()].filter(({ position }) => position === place)),
  );
  return (clip: Label | Caption, attributes: string) => {
    const text = known.get(clip);
    const rows = text && stacks.find((rows) => rows.some((row) => row.includes(text)));
    if (!rows) throw new Error("This text is not in the cut");
    const index = rows.findIndex((row) => row.includes(text));
    // The rows between a text and its edge once more, unseen. So the browser leaves as much room as they need.
    const needed = rows.slice(
      text.position === "bottom" ? index : 0,
      text.position === "top" ? index + 1 : rows.length,
    );
    const html = needed.map((row) => {
      const others = row.includes(text) && text.position !== "center" ? [text] : row;
      const spans = others.map(
        (one) =>
          `<span ${one === text ? "" : 'class="room" aria-hidden="true" '}style="color:${one.color};font-size:${one.size}px">${escapeText(one.text)}</span>`,
      );
      return `<div${row.some(({ isCaption }) => isCaption) ? ' class="captions"' : ""}>${spans.join("")}</div>`;
    });
    const edge = rows.flat().some(({ isCaption }) => isCaption) ? ";padding-bottom:36px" : "";
    return `<aside ${attributes} style="justify-content:${PLACES[text.position]}${edge}">${html.join("")}</aside>`;
  };
}
