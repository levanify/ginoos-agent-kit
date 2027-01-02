/** Starts a setup with the last release before the products came into one repository, and goes on with this version. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atEnd } from "@agent-kit/testing";
import { until } from "@agent-kit/testing";
import { test } from "vitest";
import { PINS, sdkFolder } from "../../kit/src/pins.ts";
import { newKit, thisOne } from "./kit.ts";

const RELEASE =
  "https://github.com/levanify/agent-kit-demo-app/releases/download/v0.6.0/levanify-create-agent-kit-0.6.0.tgz";

test("a setup of 0.6.0 goes on with this version, with its data and a copy of it", async (t) => {
  const old = mkdtempSync(join(tmpdir(), "released-"));
  atEnd(t, () => rmSync(old, { recursive: true, force: true }));
  const file = await fetch(RELEASE);
  assert.ok(file.ok, `${RELEASE} answered HTTP ${file.status}.`);
  writeFileSync(join(old, "kit.tgz"), Buffer.from(await file.arrayBuffer()));
  assert.equal(spawnSync("tar", ["xzf", "kit.tgz"], { cwd: old }).status, 0);

  const kit = newKit(join(old, "package/dist/main.js"));
  atEnd(t, () => kit.remove());
  const before = kit.run(
    ...["--organization", "Halden Capital", "--products", "tables,crm", "--background"],
    ...["--name", "Mia Holm", "--email", "mia@halden.example"],
  );
  assert.ok(before.ok, before.says);
  const first = await kit.agent();
  await first.call("tables_create_base", { title: "Launch plan" });
  await first.call("crm_create_company", { key: "first", data: { name: "Nordvik Marine" } });
  await first.close();
  assert.ok(kit.run("--stop").ok);

  kit.upgrade(thisOne);
  const { ok, says } = kit.run("--background");
  assert.ok(ok, says);
  assert.match(says, /A copy of your data from before is in /);
  assert.ok(existsSync(join(kit.folder, ".agent-kit/backups")));
  // This process slept while the programs ran. So the first question can go to a connection from before, which is closed.
  const agent = await until(() => kit.agent());
  atEnd(t, () => agent.close());
  assert.match(await agent.call("tables_list_bases"), /Launch plan/);
  const found = await agent.call("crm_search", { kind: "companies", q: "Nordvik" });
  assert.match(found, /Nordvik Marine/);
  // CRM has a release in the repository of all products, so its code is in another folder now.
  assert.ok(PINS.crm.repository);
  const sdks = join(kit.folder, ".agent-kit/sdks");
  assert.ok(existsSync(sdkFolder(sdks, "crm", "dist/src/server.js")));
  assert.ok(existsSync(join(sdks, "agent-crm-sdk")));
});
