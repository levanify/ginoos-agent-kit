import { check } from "../decade/store.js";
import { combine } from "./combine.js";
await combine(check(process.argv[2]));
