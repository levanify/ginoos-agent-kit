import { build } from "esbuild";
import { copyFile, cp, readdir, readFile, writeFile } from "node:fs/promises";

const { dependencies } = JSON.parse(await readFile("package.json", "utf8"));
await build({
  entryPoints: ["web/app.ts"],
  bundle: true,
  minify: true,
  outfile: "dist/web/app.js",
});
for (const file of ["index.html", "style.css", "panel.html"])
  await copyFile("web/" + file, "dist/web/" + file);
// The shared packages are not published, so their code is inside. All in one build, so that each class is there once.
const sources = await readdir("src");
await build({
  entryPoints: sources.map((name) => "src/" + name),
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "node",
  external: Object.keys(dependencies),
  outdir: "dist",
});

// Their types come along too, or `Boards` and `People` would be `any` for a host.
const SHARED = [
  "@agent-kit/product",
  "@agent-kit/database",
  "@agent-access/client",
];
const places = new Map();
for (const name of SHARED) {
  const from = "node_modules/" + name;
  await cp(from + "/dist", "dist/shared/" + name, {
    recursive: true,
    filter: (path) => !/\.\w+$/.test(path) || path.endsWith(".d.ts"),
  });
  const { exports } = JSON.parse(
    await readFile(from + "/package.json", "utf8"),
  );
  for (const [entry, { types }] of Object.entries(exports))
    places.set(
      name + entry.slice(1),
      types.replace("./dist/", `./shared/${name}/`),
    );
}
for (const file of await readdir("dist")) {
  if (!file.endsWith(".d.ts")) continue;
  const text = await readFile("dist/" + file, "utf8");
  const next = text.replace(
    /(from |import\()"(@agent-[^"]+)"/g,
    (_, before, name) =>
      `${before}"${places.get(name).replace(/\.d\.ts$/, ".js")}"`,
  );
  await writeFile("dist/" + file, next);
}
