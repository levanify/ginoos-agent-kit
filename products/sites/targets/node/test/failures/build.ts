/** Bundles the test program as the server is bundled, because Node cannot read the pages of the console. */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import manifest from "../../package.json" with { type: "json" };

const folder = fileURLToPath(new URL("../..", import.meta.url));
export default function setup(): void {
  const command = manifest.scripts.build
    .replace("src/main.ts", "test/failures/program.ts")
    .replace("dist/main.js", "dist/failures.js");
  execFileSync("pnpm", ["exec", "sh", "-c", command], { cwd: folder, stdio: "inherit" });
}
