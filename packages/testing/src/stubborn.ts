/** A program that does not stop when it is asked to, and has a child that does not either. Only `kill -9` ends them. */
import { spawn } from "node:child_process";

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => {});
if (!process.argv.includes("child"))
  spawn(process.execPath, [import.meta.filename, "child"], { stdio: "ignore" });
setInterval(() => {}, 1000);
