/** Starts `server.ts` on the source. Its files name each other as they are called once they are built. */
import { registerHooks } from "node:module";

const source = new URL("../../src/", import.meta.url).href;
registerHooks({
  resolve(name, context, next) {
    const isOurs = name.endsWith(".js") && context.parentURL !== undefined;
    const url = isOurs && name.startsWith(".") ? new URL(name, context.parentURL).href : "";
    return next(url.startsWith(source) ? url.replace(/\.js$/, ".ts") : name, context);
  },
});
await import("./server.ts");
