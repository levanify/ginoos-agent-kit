/** `setup` on one server for all tests of a file, because starting one takes longer than most of them. */
import { pretendPeople } from "@agent-access/client/testing";
import { testDatabase } from "@miso-agent-stack/database/testing";
import type { Ending } from "@miso-agent-stack/testing";
import { atEnd } from "@miso-agent-stack/testing";
import { afterAll } from "vitest";
import { createVideo } from "../src/server.ts";
import { blackThenWhite, invite, options, origin, setup as onServer } from "./support.ts";

/** What the stand-in for the encoder makes of every cut. */
export const film = blackThenWhite();
const people = pretendPeople(options);

async function open() {
  const { url, remove } = await testDatabase();
  const video = await createVideo({ origin, people, database: url, render: async () => film });
  return {
    ...video,
    async close() {
      await video.close();
      await remove();
    },
  };
}
let server: ReturnType<typeof open> | undefined;
afterAll(async () => (await server)?.close());

/** Every test brings its own people and organizations, so nobody finds the work of another test. */
export async function setup(t: Ending) {
  server ??= open();
  const world = await onServer(t, { cast: invite(people), server: await server });
  const { alice, org, client } = world;
  const own = client(people.allow(alice.id, { organization: org }));
  // There is one encoder for all tests.
  atEnd(t, async () => {
    for (const { id } of await own.list())
      while ((await own.status(id)).status === "rendering")
        await new Promise((resolve) => setTimeout(resolve, 5));
  });
  return world;
}
