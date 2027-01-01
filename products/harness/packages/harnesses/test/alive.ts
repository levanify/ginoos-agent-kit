import { existsSync, readFileSync } from "node:fs";

/** Whether this program still runs. One that has ended and that nobody has asked about yet (`Z`) does not. */
export function isAlive(pid: number): boolean {
  if (existsSync("/proc/self/stat"))
    try {
      return !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
    } catch {
      return false;
    }
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
