import { resolve } from "node:path";
import { folderOf, type Id } from "../.vitepress/sdks.ts";

export const root = resolve(import.meta.dirname, "..");
/** The whole repository, and the folder of an SDK in it. */
export const whole = resolve(root, "../..");
export const checkout = (id: Id): string => resolve(whole, folderOf(id));
