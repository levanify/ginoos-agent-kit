/** What goes wrong with every server one day. `tried` says how Sites is tried, and what is left out and why. */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testDatabase } from "@miso-agent-stack/database/testing";
import {
  type Changes,
  failureTests,
  type Thing,
  type World,
} from "@miso-agent-stack/testing/failures";
import { Effect, Redacted } from "effect";
import { describe, test } from "vitest";
import { openPostgres } from "../../src/postgres.ts";
import { migrateAll } from "../../src/server.ts";

/** One folder for all servers, as several machines have one bucket. */
const DATA_DIR = mkdtempSync(join(tmpdir(), "agent-sites-"));
// Servers that start at once in an empty folder would all make keys. On a real host they are in the settings.
const keys = { MASTER_KEY: "another one is in the settings", OWNER_KEY: "nobody signs in with it" };
writeFileSync(join(DATA_DIR, "keys.json"), JSON.stringify(keys));

/** A shared list, with one document in it. */
const newSite = async ({ call }: World): Promise<Thing> => {
  const { id } = await call("create_site", { name: "One", starter: "tracker" });
  const data = { title: "One", done: false };
  const writes = [{ op: "create", collection: "items", id: "one", data }];
  const { written } = await call("write_data", { site: id, writes });
  return { site: id, rev: written[0].rev };
};
const aSite = { on: newSite, input: ({ site }: Thing) => ({ site }) };

/** As a person does it on the page of the site. */
async function sharing({ origin, more }: World, { site }: Thing, method: string, body: object) {
  const answer = await fetch(`${origin}/sites/${site}/sharing`, {
    headers: { "content-type": "application/json", cookie: more.owner ?? "", origin },
    ...{ method, body: JSON.stringify({ principal: more.loser, ...body }) },
  });
  assert.equal(answer.status, 200, await answer.text());
}

const edit: Changes = {
  on: newSite,
  input: ({ site }, text) => ({
    ...{ site, base_version: 1, message: text },
    changes: [{ path: "words.txt", content: text }],
  }),
  async happened({ call }, { site }, text) {
    const { versions } = await call("get_site", { site });
    return versions.filter(({ message }: { message: string }) => message === text).length;
  },
  again: ["conflict"],
};

const tests = failureTests({
  program: new URL("../../dist/failures.js", import.meta.url),
  env: { DATA_DIR },
  database: testDatabase,
  actions: {
    get_guide: {
      input: () => ({}),
      keeps: "The guide says the same to everybody, and stands in the program.",
    },
    list_sites: {
      input: () => ({}),
      keeps: "Somebody who lost a site gets the list of those that they still have.",
    },
    get_site: aSite,
    read_files: aSite,
    preview_site: aSite,
    load_preview: aSite,
    query_data: { on: newSite, input: ({ site }) => ({ site, collection: "items" }) },
    get_upload_link: "Each call gives another link. Nobody sees it, and it ends after a while.",
    get_download_link: "Each call gives another link. Nobody sees it, and it ends after a while.",
    create_site: {
      input: (_, text) => ({ name: text, change_id: text }),
      async happened({ call }, _, text) {
        const { sites } = await call("list_sites", { query: text });
        return sites.length;
      },
      keeps: "Everybody in an organization may make sites of their own there.",
    },
    edit_files: edit,
    publish_site: {
      on: newSite,
      input: ({ site }) => ({ site, version: 1 }),
      async happened({ call }, { site }) {
        return (await call("get_site", { site })).live_version === 1 ? 1 : 0;
      },
    },
    trash_site: {
      ...aSite,
      async happened({ call }, { site }) {
        const { sites } = await call("list_sites", {});
        return sites.some(({ id }: { id: string }) => id === site) ? 0 : 1;
      },
      again: ["not_found"],
    },
    write_data: {
      on: newSite,
      input: ({ site, rev }, text) => ({
        site,
        writes: [{ op: "update", collection: "items", id: "one", rev, data: { title: text } }],
      }),
      async happened({ call }, { site }, text) {
        const where = { title: text };
        return (await call("query_data", { site, collection: "items", where })).total;
      },
      again: ["conflict"],
    },
    refresh_source:
      "It asks a service on the internet and puts its answer in the place of the one before. A server that was killed meanwhile keeps the source for five minutes.",
  },
  losing: {
    give: (world, thing) => sharing(world, thing, "POST", { role: "owner" }),
    take: (world, thing) => sharing(world, thing, "DELETE", {}),
  },
  programs: "Sites starts no other programs.",
  queue: "Sites does everything while somebody waits for it, or looks once a minute what is due.",
  // The one in which everything was made that is there today.
  released: (url) =>
    Effect.runPromise(Effect.scoped(Effect.flatMap(openPostgres(Redacted.make(url)), migrateAll))),
});
// Each has a server and a database of its own, and mostly waits.
describe("what goes wrong one day", { concurrent: true }, () => {
  for (const { name, options, run } of tests) test(name, options, run);
});
