/** The one search. The server and the page both use it, so they find the same. */

export interface Searchable {
  name: string;
  email?: string | null | undefined;
  phone?: string | undefined;
  notes?: string | undefined;
  domain?: string | undefined;
  title?: string | undefined;
  source?: string | undefined;
  tags?: string[] | undefined;
  companyId?: string | null | undefined;
}

/**
 * The items that have every word of `q` in some field or in the name of their company. The whole name comes
 * first, then all words in the name, then the rest. Items that match equally well keep their order.
 */
export function search<T>(
  items: T[],
  q: string,
  recordOf: (item: T) => Searchable,
  companyOf: (id: string) => string | undefined,
): T[] {
  const words = fold(q)
    .split(/[\s,]+/)
    .filter(Boolean);
  if (!words.length) return items;
  const whole = words.join(" ");
  const [same, named, others]: [T[], T[], T[]] = [[], [], []];
  for (const item of items) {
    const record = recordOf(item);
    const name = fold(record.name);
    if (name === whole) same.push(item);
    else if (words.every((word) => name.includes(word))) named.push(item);
    else {
      const all = fold(
        [
          record.name,
          record.companyId && companyOf(record.companyId),
          record.email,
          record.phone,
          record.domain,
          record.title,
          record.source,
          record.notes,
          ...(record.tags ?? []),
        ].join("\n"),
      );
      if (words.every((word) => all.includes(word))) others.push(item);
    }
  }
  return [...same, ...named, ...others];
}

/** Letters that Unicode does not take apart, as people type them on another keyboard. */
const LETTERS: Record<string, string> = {
  ...{ ß: "ss", æ: "ae", œ: "oe", þ: "th" },
  ...{ ø: "o", ł: "l", đ: "d", ð: "d", ħ: "h", ς: "σ" },
};
const LETTER = new RegExp(`[${Object.keys(LETTERS).join("")}]`, "g");
/** The accents of Latin, Greek and Cyrillic, and the vowel points of Hebrew and Arabic. */
const MARKS =
  /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u064b-\u065f\u0670]/g;
/**
 * The form in which texts are compared in a search: without case, accents and other ways to write the same.
 * Marks that make another letter stay, as in Japanese, Korean and Hindi.
 */
export const fold = (text: string) =>
  text
    .normalize("NFKD")
    // Some letters are only the same through their capitals, such as ı and i.
    .toUpperCase()
    .normalize("NFKD")
    .replace(MARKS, "")
    .toLowerCase()
    .replace(LETTER, (letter) => LETTERS[letter] ?? letter)
    .normalize("NFC");
