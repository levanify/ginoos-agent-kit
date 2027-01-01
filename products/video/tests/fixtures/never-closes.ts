/** A program that begins a film and three saves, waits for none and never calls `close`. The database is in its argument. */
import { pretendPeople } from "@agent-access/client/testing";
import { createClient } from "../../src/client.ts";
import { createVideo, peopleOf } from "../../src/server.ts";

const origin = "https://video.example.com";
const people = pretendPeople(peopleOf(origin));
const token = people.allow(people.person("Alice").id);
const { app } = await createVideo({
  ...{ origin, people, database: process.argv[2] ?? "" },
  // The timer holds nothing, so only Video itself can keep the program until the film is saved.
  render: () => new Promise((resolve) => setTimeout(() => resolve(Uint8Array.of(1)), 1000).unref()),
});
const sdk = createClient({
  origin,
  token,
  fetch: async (to, init) => app.request(String(to), init),
});
const { id } = await sdk.create({ title: "Not waited for" });
await sdk.startRender(id, 1);
for (const title of ["One", "Two", "Three"]) void sdk.create({ title });
