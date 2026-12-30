import { build } from "esbuild";
import { copyFile } from "node:fs/promises";
await build({
  entryPoints: ["web/app.ts"],
  bundle: true,
  minify: true,
  outfile: "dist/web/app.js",
});
for (const file of ["index.html", "style.css", "panel.html"])
  await copyFile("web/" + file, "dist/web/" + file);
// Agent Access is distributed as a local tarball. Inline its runtime so consumers can install from a packed SDK.
await build({
  entryPoints: ["src/server.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  external: ["./http.js", "./index.js", "./demo.js", "@hono/node-server"],
  outfile: "dist/server.js",
});
