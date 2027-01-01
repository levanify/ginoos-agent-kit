import { copyFileSync } from "node:fs";
import { build } from "esbuild";
await build({
  entryPoints: ["web/app.tsx"],
  bundle: true,
  minify: true,
  outdir: "dist",
  define: { "process.env.NODE_ENV": '"production"' },
});
copyFileSync("web/index.html", "dist/index.html");
