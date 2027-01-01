import { test } from "vitest";
import { tries } from "./tries.ts";

tries((name, work) => test(name, (t) => work(t)));
