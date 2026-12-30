import { existsSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const folder = new URL("../public/", import.meta.url);
/** A page of `public`. */
export const page = (name: string) => readFileSync(new URL(name, folder), "utf8");
/** A script of `public` without its types, which is how Node runs the server as well. There is no build. */
export const script = (name: string) => stripTypeScriptTypes(page(name));
/**
 * The compact editor in one file, because its sandbox loads nothing else. So the modules that it uses come along in
 * the place of their imports. They may not import others.
 */
export function panelPage() {
  const code = script("panel.ts").replaceAll(/^import \{[^}]+\} from "([^"]+)";$/gm, (_, from: string) => {
    const module = from.startsWith("./")
      ? script(from.slice(2))
      : readFileSync(new URL(import.meta.resolve(from)), "utf8");
    return module.replaceAll(/^export /gm, "");
  });
  if (/^import /m.test(code)) throw Error("public/panel.ts and the modules that it uses import too much.");
  return page("panel.html").replace("/* panel.ts */", () => code);
}
/** A module of Studio, or nothing if there is none with this name. */
export const studioModule = (name: string) =>
  /^[a-z]+\.ts$/.test(name) && existsSync(new URL("studio/" + name, folder))
    ? script("studio/" + name)
    : null;
