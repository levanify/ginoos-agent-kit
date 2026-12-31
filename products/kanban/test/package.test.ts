import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);

/** `@agent-access/client` and `@agent-kit/database` are not published: build.mjs puts what runs of them into dist/. */
test("the package runs with only its dependencies", () => {
  const { dependencies } = JSON.parse(
    readFileSync(new URL("package.json", root), "utf8"),
  );
  const files = readdirSync(new URL("dist/", root)).filter((x) =>
    x.endsWith(".js"),
  );
  assert(files.includes("index.js") && files.includes("server.js"));
  for (const file of files) {
    const code = readFileSync(new URL("dist/" + file, root), "utf8");
    for (const [, name = ""] of code.matchAll(
      /^(?:import\s*|(?:import|export)\b[^"';]*\bfrom\s*)["']([^"']+)["']/gm,
    )) {
      if (/^(node:|\.)/.test(name)) continue;
      const [first = "", second] = name.split("/");
      const owner = first.startsWith("@") ? `${first}/${second}` : first;
      assert(
        Object.hasOwn(dependencies, owner),
        `dist/${file} needs ${owner}. Import only its types, or add it to dependencies.`,
      );
    }
  }
  // What the bundled code needs, in the version that it was tested with.
  const inside = JSON.parse(
    readFileSync(
      new URL("node_modules/@agent-kit/database/package.json", root),
      "utf8",
    ),
  ).dependencies;
  for (const name of ["pg", "@electric-sql/pglite"])
    assert.equal(dependencies[name], inside[name], name);
});

test("the example of the README runs", () => {
  const example = fileURLToPath(new URL("examples/team.mjs", root));
  const said = execFileSync(process.execPath, [example], { encoding: "utf8" });
  assert.match(said, /Repair checkout on mobile/);
});
