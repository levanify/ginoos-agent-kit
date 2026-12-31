/** The files of the pages. Browsers get them without types: there is no build. */
import { existsSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const folder = new URL("../public/", import.meta.url);
/** A page of `public`. */
export const page = (name: string) => readFileSync(new URL(name, folder), "utf8");
/** A script of `public` without its types, which is how Node runs the server as well. */
const script = (name: string) => stripTypeScriptTypes(page(name));
/**
 * The compact editor in one file, because its sandbox loads nothing else. So the modules that it uses come along in
 * the place of their imports. They may not import others: tests/contract.test.ts looks at that.
 */
export function panelPage() {
  const code = script("panel.ts").replaceAll(/^import \{[^}]+\} from "([^"]+)";$/gm, (_, from: string) => {
    const module = from.startsWith("./")
      ? script(from.slice(2))
      : readFileSync(new URL(import.meta.resolve(from)), "utf8");
    return module.replaceAll(/^export /gm, "");
  });
  return page("panel.html").replace("/* panel.ts */", () => code);
}

const share = import.meta.resolve("@agent-access/client/share-element");
/** Scripts of packages that the pages load. */
const packages = new Map([
  ["share-element.js", new URL(share)],
  ["share-words.js", new URL("share-words.js", share)],
  ["runtime.js", new URL(import.meta.resolve("@hyperframes/core/runtime"))],
]);
const PLAYER =
  /^(?:hyperframes-player|chunk-[A-Z0-9]+|parent-audio-[A-Z0-9]+|hyperframe\.runtime\.iife)\.js$/;
const javascript = (code: string) => new Response(code, { headers: { "content-type": "text/javascript" } });

/** What is below `/static/`, or nothing if there is no such file. */
export function staticFile(name: string): Response | undefined {
  if (name === "studio.css") return new Response(page(name), { headers: { "content-type": "text/css" } });
  const [, module] = /^studio\/([a-z]+\.ts)$/.exec(name) ?? [];
  if (module !== undefined)
    return existsSync(new URL(`studio/${module}`, folder)) ? javascript(script(`studio/${module}`)) : undefined;
  const file =
    packages.get(name) ??
    (PLAYER.test(name) ? new URL(name, import.meta.resolve("@hyperframes/player")) : undefined);
  return file && existsSync(file) ? javascript(readFileSync(file, "utf8")) : undefined;
}
