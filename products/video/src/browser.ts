import { existsSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const folder = new URL("../public/", import.meta.url);
/** A page of `public`. */
export const page = (name: string) => readFileSync(new URL(name, folder), "utf8");
/** A script of `public` without its types, which is how Node runs the server as well. There is no build. */
export const script = (name: string) => stripTypeScriptTypes(page(name));
/**
 * The compact editor in one file, because its sandbox loads nothing else. So the one function that it takes from
 * a package comes along in the place of its import.
 */
export function panelPage() {
  const imported = 'import { toolName } from "@agent-kit/product/panel";';
  const code = script("panel.ts");
  if (!code.includes(imported)) throw Error("public/panel.ts has to import toolName, and no other code.");
  const toolName = readFileSync(new URL(import.meta.resolve("@agent-kit/product/panel")), "utf8");
  return page("panel.html").replace("/* panel.ts */", () =>
    code.replace(imported, () => toolName.replaceAll(/^export /gm, "")),
  );
}
/** A module of Studio, or nothing if there is none with this name. */
export const studioModule = (name: string) =>
  /^[a-z]+\.ts$/.test(name) && existsSync(new URL("studio/" + name, folder))
    ? script("studio/" + name)
    : null;
