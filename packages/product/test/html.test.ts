/** Node takes the types out of a file, and does not know the tags of `html.tsx`. */
import { tsImport } from "tsx/esm/api";

await tsImport("./html.tsx", import.meta.url);
