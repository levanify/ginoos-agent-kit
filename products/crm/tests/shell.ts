/** Runs the commands of package.json as their own processes, without settings of whoever runs the tests. */
import { spawnSync } from "node:child_process";

export const clean = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^((CRM|AGENT_ACCESS|DATABASE)_|SQLITE_FILE$)/.test(name),
  ),
);
/** Runs a command to its end. */
export function run(
  script: string,
  args: string[],
  env: Record<string, string>,
) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [`src/${script}.ts`, ...args],
    { env: { ...clean, ...env }, encoding: "utf8" },
  );
  return { status, stdout, stderr };
}
