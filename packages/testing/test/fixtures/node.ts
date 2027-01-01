import { test } from "node:test";
import { tries } from "./tries.ts";

tries((name, work) => void test(name, (t) => work(t)));
