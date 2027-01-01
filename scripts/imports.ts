/** Reads the imports of a file, without those that stand in a text or a comment. */
export interface Parts {
  bare: string;
  spoken: string;
}
/** The code without comments (`spoken`), and also without the insides of texts (`bare`). Every character keeps its place. */
export const strip = (text: string): Parts => {
  const bare = text.split("");
  const spoken = text.split("");
  const hide = (list: string[], from: number, to: number) => {
    for (let i = from; i < Math.min(to, text.length); i++) if (list[i] !== "\n") list[i] = " ";
  };
  /** The depth of `{` at which each open `${` began. */
  const inside: number[] = [];
  let depth = 0;
  let last = "";
  let i = 0;
  const template = () => {
    const from = i;
    while (i < text.length && text[i] !== "`" && !(text[i] === "$" && text[i + 1] === "{"))
      i += text[i] === "\\" ? 2 : 1;
    hide(bare, from, i);
    last = text[i] === "$" ? "{" : "`";
    if (text[i] === "$") inside.push(depth);
    i += text[i] === "$" ? 2 : 1;
  };
  while (i < text.length) {
    const char = text[i] ?? "";
    const next = text[i + 1];
    if (char === "/" && (next === "/" || next === "*")) {
      const end = next === "/" ? text.indexOf("\n", i) : text.indexOf("*/", i + 2) + 2;
      const to = end < i + 2 ? text.length : end;
      hide(bare, i, to);
      hide(spoken, i, to);
      i = to;
      continue;
    }
    if (char === "`" || (char === "}" && inside.length && inside.at(-1) === depth)) {
      if (char === "}") inside.pop();
      i++;
      template();
      continue;
    }
    const isRegex =
      char === "/" &&
      next !== ">" &&
      (last === "" ||
        /[(,=:[!&|?{;+*%~^>-]/.test(last) ||
        /\b(return|typeof|case|in|of|void|do|else|yield|await)\s*$/.test(
          text.slice(Math.max(0, i - 12), i),
        ));
    if (char === '"' || char === "'" || isRegex) {
      let end = i + 1;
      let isSet = false;
      while (end < text.length && text[end] !== "\n" && (isSet || text[end] !== char)) {
        if (isRegex && text[end] === "[") isSet = true;
        else if (text[end] === "]") isSet = false;
        end += text[end] === "\\" ? 2 : 1;
      }
      // A quote that does not end on its line stands in the words of a page.
      if (text[end] === char) {
        hide(bare, i + 1, end);
        i = end;
      }
    } else if (char === "{") depth++;
    else if (char === "}") depth--;
    if (!/\s/.test(char)) last = char;
    i++;
  }
  return { bare: bare.join(""), spoken: spoken.join("") };
};
const CLAUSE = String.raw`(?:type\s+)?(?:([\w$]+)\s*,?\s*)?(\{[^{}]*\}|\*(?:\s*as\s+[\w$]+)?)?`;
const IMPORTS = [
  new RegExp(String.raw`(?<![\w$.])(?<word>import|export)\s*${CLAUSE}\s*from\s*(?=["'])`, "g"),
  /(?<![\w$.])(?<word>import)\s*(?=["'])/g,
  /(?<![\w$.])(?<word>import|require)\s*\(\s*(?=["'`])/g,
  // A worker runs the file. Any other address of a file is only for reading it.
  /\bWorker\s*\(\s*new\s+(?<word>URL)\s*\(\s*(?=["'`])/g,
];
/** What a file imports, and what it hands on: `{ wanted, names, all, isExport, isType, isLater, at }`. `all` is a whole module, `isLater` one that loads only when it is needed. */
export const importsIn = ({ bare, spoken }: Parts) =>
  IMPORTS.flatMap((pattern) =>
    [...bare.matchAll(pattern)].flatMap((match) => {
      const word = match.groups?.word;
      const start = match.index + match[0].length;
      const end = spoken.indexOf(spoken[start] ?? "", start + 1);
      const wanted = spoken.slice(start + 1, end);
      if (word === "URL" && !wanted.startsWith(".")) return [];
      const list = match[3]?.startsWith("{")
        ? match[3]
            .slice(1, -1)
            .split(",")
            .map((name) =>
              name
                .trim()
                .replace(/^type\s+/, "")
                .split(/\s+as\s+/),
            )
            .filter(([name]) => name)
        : [];
      if (match[2] && match[2] !== "type") list.push(["default", match[2]]);
      return [
        {
          wanted,
          names: list,
          all: !list.length,
          isExport: word === "export",
          isType: /^(import|export)\s*type(\s*[{*]|\s+(?!from\b)[\w$])/.test(match[0]),
          isLater: /\($/.test(match[0].trimEnd()),
          at: match.index,
        },
      ];
    }),
  );
