import { existsSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const folder = new URL("../public/", import.meta.url);
/** A page of `public`. */
export const page = (name: string) => readFileSync(new URL(name, folder), "utf8");
/** A script of `public` without its types, which is how Node runs the server as well. There is no build. */
export const script = (name: string) => stripTypeScriptTypes(page(name));
/** A module of Studio, or nothing if there is none with this name. */
export const studioModule = (name: string) =>
  /^[a-z]+\.ts$/.test(name) && existsSync(new URL("studio/" + name, folder))
    ? script("studio/" + name)
    : null;
