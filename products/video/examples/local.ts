import { randomUUID } from "node:crypto";
import { readPeople } from "@agent-access/client";
import { createClient } from "../src/client.ts";
import { createVideo, peopleOf } from "../src/server.ts";

/** A service in this process for one person, and an SDK client for it. Nothing listens and nothing is kept. */
export async function local() {
  const origin = "http://localhost:4800";
  const people = readPeople({ OWNER_KEY: randomUUID() }, peopleOf(origin));
  const { app, close } = await createVideo({ origin, people, database: "memory:" });
  const me = await people.identity("me");
  const token = me && (await people.connecting(me)).key;
  if (!token) throw Error("The owner has no agent token.");
  const sdk = createClient({
    origin,
    token,
    fetch: async (url, init) => app.request(url.toString(), init),
  });
  return { sdk, close };
}
