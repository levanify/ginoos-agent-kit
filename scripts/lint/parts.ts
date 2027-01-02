/**
 * `lint` of a product that is too big for one run: the same command for each part in `lintParts` of standard.json, one after another.
 * It goes on after a part with mistakes, so that one run says all of them.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const command = resolve(import.meta.dirname, "../../node_modules/.bin/effect-tsgo");
const settings: { readonly lintParts: { readonly parts: readonly (readonly string[])[] } } =
  JSON.parse(readFileSync(join(process.cwd(), "standard.json"), "utf8"));
for (const part of settings.lintParts.parts) {
  const args = ["oxlint", "--type-aware", "--type-check", ...process.argv.slice(2), ...part];
  const { status, signal, error } = spawnSync(command, args, { stdio: "inherit" });
  if (status === 0) continue;
  // The system stops a run that takes too much memory, and then nothing was said about this part.
  if (status === null) console.error(`lint ended early in ${part.join(" ")}: ${error ?? signal}`);
  process.exitCode = 1;
}
