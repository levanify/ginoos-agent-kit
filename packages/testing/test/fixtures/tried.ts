/** How the small server of `server.ts` is tried, for both runners. */
import pg from "pg";
import type { Thing, Tried, World } from "../../src/failures/index.ts";

const admin = process.env.TEST_DATABASE_URL;

/** As `testDatabase` of the database package, which cannot be used here because it uses this one. */
async function database() {
  const name = `test_${crypto.randomUUID().replaceAll("-", "")}`;
  const ask = async (text: string) => {
    const client = new pg.Client(admin);
    await client.connect();
    await client.query(text).finally(() => client.end());
  };
  await ask(`CREATE DATABASE ${name}`);
  const url = new URL(admin ?? "");
  url.pathname = name;
  return { url: url.href, remove: () => ask(`DROP DATABASE ${name} WITH (FORCE)`) };
}
const on = async ({ call }: World): Promise<Thing> => {
  const { id } = await call("add", { text: "one", change: crypto.randomUUID() });
  return { id };
};
const sent = async ({ call }: World, text: string): Promise<number> =>
  (await call("sent", { text })).times;
export const tried: Tried = {
  program: new URL("server.ts", import.meta.url),
  ...{ database, longestWork: 4000 },
  actions: {
    list: { input: () => ({}), keeps: "Nobody waits for a list." },
    sent: { input: (_, text) => ({ text }), keeps: "Nobody waits for a number." },
    read: { on, input: ({ id }) => ({ id }) },
    add: {
      input: (_, text) => ({ text, change: text }),
      happened: (world, _, text) => sent(world, text),
      keeps: "It looks at no rights of its own.",
    },
    append: {
      on,
      input: ({ id }, text) => ({ id, text }),
      happened: async ({ call }, { id }, text) =>
        (await call("read", { id })).body.split(text).length - 1,
    },
    put: "The queue below is filled with it.",
    start_program: "The stop below starts one with it.",
  },
  losing: { take: ({ tell }) => tell("leave"), restore: ({ tell }) => tell("come") },
  programs: ({ call }) => call("start_program", {}),
  queue: {
    put: ({ call }, change, text) => call("put", { change, text }),
    isDone: async (world, text) => (await sent(world, text)) === 1,
  },
  released: "It was never released before.",
};
