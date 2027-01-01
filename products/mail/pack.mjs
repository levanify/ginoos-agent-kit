import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, copyFileSync, readFileSync } from "node:fs";
const { name, version, dependencies } = JSON.parse(readFileSync("package.json", "utf8"));
const folder = "dist/client";
// Nothing from an earlier run may get into the package.
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
for (const name of ["sdk", "client", "calls", "types"])
  for (const f of [name + ".js", name + ".d.ts"]) copyFileSync("dist/" + f, folder + "/" + f);
const { effect } = dependencies;
copyFileSync("docs/sdk.md", folder + "/README.md");
writeFileSync(
  folder + "/package.json",
  JSON.stringify(
    {
      name,
      version,
      license: "Apache-2.0",
      type: "module",
      main: "./sdk.js",
      types: "./sdk.d.ts",
      exports: {
        ".": { types: "./sdk.d.ts", default: "./sdk.js" },
        "./effect": { types: "./client.d.ts", default: "./client.js" },
      },
      // Only for `agent-mail-sdk/effect`. The rest needs nothing.
      peerDependencies: { effect },
      peerDependenciesMeta: { effect: { optional: true } },
      private: true,
    },
    null,
    2,
  ),
);
execFileSync("pnpm", ["pack", "--pack-destination", ".."], { cwd: folder, stdio: "inherit" });
