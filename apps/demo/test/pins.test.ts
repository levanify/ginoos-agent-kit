import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { productIds, type SdkId } from "../kit/src/folders.ts";
import { foldersOf, isShared, OFFICE_ENGINE, PINS, repositoryOf, SHARED } from "../kit/src/pins.ts";
import { newest, readTags, releasesOf } from "../scripts/tags.ts";

test("every product has a pin, and so have Access, Kit and Doc Parser", () => {
  const wanted: SdkId[] = [...productIds, "access", "kit", "doc-parser"];
  assert.deepEqual(Object.keys(PINS).sort(), wanted.sort());
  for (const { commit, version } of Object.values(PINS)) {
    assert.match(commit, /^[0-9a-f]{40}$/);
    assert.match(version, /^\d/);
  }
  assert.match(OFFICE_ENGINE.sha256, /^[0-9a-f]{64}$/);
  const tag = `${isShared("office") ? "office-" : ""}v${PINS.office.version}`;
  assert.ok(
    OFFICE_ENGINE.url.startsWith(
      `https://github.com/levanify/${repositoryOf("office")}/releases/download/${tag}/`,
    ),
  );
});

test("the newest release is the highest number, and never one that is not finished", () => {
  const names = ["v0.9.0", "v0.10.0", "v1.0.0-beta.1", "v0.2.0", "latest"];
  assert.equal(newest(names), "v0.10.0");
  assert.equal(newest(["v0.1.0-beta.1"]), undefined);
});

test("an annotated tag gives the commit that it names, and not its own", () => {
  const tags = readTags(
    ["aa1\trefs/tags/v0.1.0", "bb2\trefs/tags/v0.2.0", "cc3\trefs/tags/v0.2.0^{}"].join("\n"),
  );
  assert.deepEqual(
    [...tags],
    [
      ["v0.1.0", "aa1"],
      ["v0.2.0", "cc3"],
    ],
  );
});

test("a release is found in either repository, and the one of its own wins when both have it", () => {
  const own = new Map([["v0.5.0", "aa1"]]);
  const shared = new Map([
    ["crm-v0.5.0", "bb2"],
    ["crm-v0.5.1", "cc3"],
    ["kanban-v0.9.0", "dd4"],
    ["agent-kit-v0.4.0", "ee5"],
  ]);
  const crm = releasesOf("crm", own, shared);
  assert.equal(newest([...crm.keys()]), "v0.5.1");
  assert.deepEqual(crm.get("v0.5.0"), { version: "0.5.0", commit: "aa1", tag: "v0.5.0" });
  assert.deepEqual(crm.get("v0.5.1"), {
    ...{ version: "0.5.1", commit: "cc3", tag: "crm-v0.5.1", repository: SHARED },
  });
  assert.deepEqual([...releasesOf("kit", new Map(), shared).keys()], ["v0.4.0"]);
});

test("everything in this repository that a product is built with is fetched with it", () => {
  const top = join(import.meta.dirname, "../../..");
  const packages = globSync(["packages/*/package.json", "products/**/package.json"], {
    ...{ cwd: top, exclude: ["**/node_modules", "**/dist"] },
  }).map((file) => {
    const { name, dependencies, devDependencies } = JSON.parse(
      readFileSync(join(top, file), "utf8"),
    ) as { name: string } & Record<string, Record<string, string> | undefined>;
    const uses = Object.entries({ ...devDependencies, ...dependencies });
    return {
      ...{ name, folder: `${dirname(file)}/` },
      uses: uses.flatMap(([used, range]) => (range.startsWith("workspace:") ? [used] : [])),
    };
  });
  for (const id of Object.keys(PINS) as SdkId[]) {
    const isFetched = (folder: string) =>
      foldersOf(id).some((one) => folder.startsWith(`${one}/`) || folder === `${one}/`);
    for (const { folder, uses } of packages.filter((one) => isFetched(one.folder)))
      for (const used of uses) {
        const there = packages.find(({ name }) => name === used)?.folder ?? used;
        assert.ok(isFetched(there), `${id}: ${folder} uses ${there}. Add it to foldersOf.`);
      }
  }
});
