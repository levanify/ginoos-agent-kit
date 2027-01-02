/** Renders and the server that makes them: what is left of a film when it is stopped, or gone in the middle. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { pretendPeople } from "@agent-access/client/testing";
import { openDatabase } from "@miso-agent-stack/database";
import { atEnd } from "@miso-agent-stack/testing";
import { type TestContext, test, vi } from "vitest";
import { createClient } from "../src/client.ts";
import { Refusal } from "../src/engine.ts";
import { MIGRATIONS } from "../src/schema.ts";
import { createVideo, type Render } from "../src/server.ts";
import { lasting, options, origin, setup } from "./support.ts";

const film = Uint8Array.of(1, 2, 3);
const makes: Render = async () => film;
/** Says when it began, and ends only when nobody wants the film any more. */
function endless() {
  const began = Promise.withResolvers<void>();
  const seen = { stopped: false };
  const render: Render = (_cut, _media, _asset, signal) => {
    began.resolve();
    return new Promise((_, reject) =>
      signal.addEventListener("abort", () => {
        seen.stopped = true;
        reject(signal.reason);
      }),
    );
  };
  return { began: began.promise, seen, render };
}

/** One database and one agent, for servers that run one after the other. */
async function place(t: TestContext) {
  const url = await lasting(t);
  const people = pretendPeople(options);
  const token = people.allow(people.person("Alice").id);
  async function start(render: Render) {
    const { app, close } = await createVideo({ origin, people, database: url, render });
    atEnd(t, close);
    const sdk = createClient({
      origin,
      token,
      fetch: async (to, init) => app.request(String(to), init),
    });
    /** How the render ended. */
    const ended = async (id: string) => {
      for (;;) {
        const { status } = await sdk.status(id);
        if (status !== "rendering") return status;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    return { sdk, close, ended };
  }
  /** What happens to the database while no server has it. */
  async function meanwhile(...statements: string[]) {
    const db = await openDatabase({ url, name: "video", migrations: MIGRATIONS });
    for (const statement of statements) await db.run(statement);
    await db.close();
  }
  return { start, meanwhile };
}

test("a server that is stopped ends its render at once, and the film can be made again", async (t) => {
  const { start } = await place(t);
  const { render, began, seen } = endless();
  const first = await start(render);
  const { id } = await first.sdk.create();
  await first.sdk.startRender(id, 1);
  await began;
  await first.close();
  assert.ok(seen.stopped, "Nobody told the renderer");

  let made = 0;
  const second = await start(async () => {
    made++;
    return film;
  });
  assert.equal(
    (await second.sdk.status(id)).status,
    "failed",
    "Nobody waits for a film that nobody makes",
  );
  await second.sdk.startRender(id, 1);
  assert.equal(await second.ended(id), "ready");
  assert.deepEqual(await second.sdk.download(id, 1), film);
  assert.equal(made, 1, "The one that was stopped was made as well");
});

test("a caller who waits for a film does not hold up the end, and hears of it", async (t) => {
  const { start } = await place(t);
  const began = Promise.withResolvers<void>();
  // One that looks at no signal, as every renderer was written before there was one.
  const { sdk, close } = await start(() => {
    began.resolve();
    return new Promise(() => {});
  });
  const { id } = await sdk.create();
  const waiting = assert.rejects(sdk.render(id, 1), {
    status: 503,
    message: /closed before the film was done/,
  });
  await began.promise;
  // The end gives it eight seconds. Here these take less than one.
  const later = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (work: () => void, time = 0) =>
    later(work, time > 5_000 ? time / 10 : time),
  );
  await close();
  await waiting;
});

test("what was asked before the end is saved, and what is asked later is refused", async (t) => {
  const { start } = await place(t);
  const first = await start(makes);
  const titles = ["One", "Three", "Two"];
  const saves = Promise.all(titles.map((title) => first.sdk.create({ title })));
  await first.close();
  await saves;
  await assert.rejects(first.sdk.create({ title: "Late" }), { status: 503 });
  const kept = await (await start(makes)).sdk.list();
  assert.deepEqual(kept.map(({ title }) => title).sort(), titles);
});

test("a program that never closes Video ends by itself, once everything is saved", async (t) => {
  const url = await lasting(t);
  const program = fileURLToPath(new URL("fixtures/never-closes.ts", import.meta.url));
  const child = spawn(process.execPath, [program, url], { stdio: ["ignore", "ignore", "inherit"] });
  atEnd(t, () => child.kill("SIGKILL"));
  assert.equal((await once(child, "exit"))[0], 0);
  const db = await openDatabase({ url, name: "video", migrations: MIGRATIONS });
  assert.deepEqual(await db.all("SELECT status,bytes FROM jobs"), [{ status: "ready", bytes: 1 }]);
  assert.deepEqual(await db.one("SELECT count(*)::int AS saved FROM projects"), { saved: 4 });
  await db.close();
});

test("whoever waits for a film hears why the renderer of a program made none", async (t) => {
  const { people, key, sdk, send } = await setup(t, {
    render: async (cut, _media, asset) => {
      if (cut.title === "Refused") throw new Refusal(400, "too_loud", "Turn it down.");
      if (cut.title === "Broken") throw new Error("Secret");
      const missing = await asset(crypto.randomUUID()).catch((error: unknown) => error);
      assert.ok(missing instanceof Refusal, "A renderer knows a refusal by its class");
      if (cut.title === "Missing") throw missing;
      if (cut.title === "Own") throw new Refusal(409, "own", "Upload it again.");
      return film;
    },
  });
  const cases = [
    ["Refused", 400, "too_loud", "Turn it down.", "refused"],
    ["Missing", 404, "not_found", "Video or asset unavailable.", "refused"],
    ["Own", 409, "own", "Upload it again.", "refused"],
    ["Broken", 500, "internal", "Video request failed.", "failed"],
  ] as const;
  for (const [title, status, code, message, outcome] of cases) {
    const { id } = await sdk.create({ title });
    const answer = await send(key, "POST", `/videos/${id}/render`, { revision: 1 });
    assert.deepEqual([answer.status, await answer.json()], [status, { error: { code, message } }]);
    assert.equal(people.actions.at(-1)?.outcome, outcome);
    assert.equal((await sdk.status(id)).status, "failed");
  }
  const { id } = await sdk.create({ title: "Without it" });
  assert.equal((await sdk.render(id, 1)).bytes, film.length);
});

test("a render whose server was gone in the middle has failed a moment after the next start", async (t) => {
  const { start, meanwhile } = await place(t);
  const { render, began } = endless();
  const first = await start(render);
  const { id } = await first.sdk.create();
  await first.sdk.startRender(id, 1);
  await began;
  await first.close();
  // As a server leaves it that had no time to say anything, half a minute later.
  await meanwhile(
    "UPDATE jobs SET status='rendering',problem=NULL",
    `UPDATE agent_jobs SET state='pending',attempts=1,acquired_by=gen_random_uuid(),
     acquired_at=now()-interval '1 minute',visible_at=now()-interval '1 minute'`,
  );
  const second = await start(makes);
  assert.equal(
    await second.ended(id),
    "failed",
    "It is tried once, because it may be what ended the server",
  );
  await second.sdk.startRender(id, 1);
  assert.equal(await second.ended(id), "ready");
});

test("a render that was stored and never begun is made after the next start", async (t) => {
  const { start, meanwhile } = await place(t);
  const { render, began } = endless();
  const first = await start(render);
  const { id } = await first.sdk.create();
  await first.sdk.startRender(id, 1);
  await began;
  await first.close();
  await meanwhile(
    "UPDATE jobs SET status='rendering',problem=NULL",
    "UPDATE agent_jobs SET state='pending',attempts=0,acquired_by=NULL,acquired_at=NULL,visible_at=now()",
  );
  const second = await start(makes);
  assert.equal(await second.ended(id), "ready");
});

test("a render of an older version keeps the encoder until its lease ends, as it did there", async (t) => {
  const { start, meanwhile } = await place(t);
  const first = await start(makes);
  const { id } = await first.sdk.create();
  await first.close();
  const lease = (end: string) =>
    `INSERT INTO jobs(job,project,revision,status,lease,updated)
     VALUES(gen_random_uuid()::text,'${id}',1,'rendering',(extract(epoch FROM now())*1000)::bigint+${end},0)`;
  await meanwhile(lease("300000"));
  const second = await start(makes);
  assert.equal((await second.sdk.status(id)).status, "rendering");
  await assert.rejects(second.sdk.startRender(id, 1), { status: 503 });
  await second.close();

  await meanwhile("DELETE FROM jobs", lease("-1"));
  const third = await start(makes);
  assert.equal((await third.sdk.status(id)).status, "failed");
  assert.equal((await third.sdk.render(id, 1)).bytes, film.length);
});

test("an edit during a render makes its film worthless, and the next revision has its own", async (t) => {
  const { start } = await place(t);
  const output = Promise.withResolvers<Uint8Array>();
  const began = Promise.withResolvers<void>();
  const { sdk, ended } = await start(async (cut) => {
    began.resolve();
    return cut.revision === 1 ? output.promise : film;
  });
  const { id, scenes } = await sdk.create();
  await sdk.startRender(id, 1);
  await began.promise;
  await sdk.edit(id, { revision: 1, title: "Changed", scenes });
  assert.deepEqual(await sdk.status(id).then(({ revision, status }) => [revision, status]), [
    2,
    "unrendered",
  ]);
  await assert.rejects(
    sdk.startRender(id, 2),
    { status: 503 },
    "The encoder still works on the old one",
  );
  output.resolve(film);
  await assert.rejects(sdk.download(id, 1), { status: 404 });
  while (!(await sdk.startRender(id, 2).then(Boolean, () => false)))
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await ended(id), "ready");
});
