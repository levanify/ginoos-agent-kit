/** The real program, when it is killed or asked to end in the middle of something. One program serves all of these tests. */
import { once } from "node:events";
import { connect } from "node:net";
import { beforeAll, expect, test } from "vitest";
import {
  addPerson,
  forAll,
  listenTo,
  newBase,
  Program,
  type Reply,
  second,
  sent,
  setDeal,
  sleep,
} from "./support.ts";

let program: Program;
beforeAll(async () => {
  const [started, end] = await forAll(() => Program.start());
  program = started;
  return end;
});
const page = (method: string, path: string, body?: unknown) => program.page(method, path, body);
/** Sends the beginning of a request, and leaves the rest to the test once the program has read that. */
async function half(path: string, length: number, begins: string, cookie = "") {
  const { hostname, port, host } = new URL(program.origin),
    socket = connect(Number(port), hostname);
  await once(socket, "connect");
  const lines = [
    `POST ${path} HTTP/1.1`,
    ...[`Host: ${host}`, `Origin: ${program.origin}`, `Cookie: ${cookie}`],
    ...["Content-Type: application/json", `Content-Length: ${length}`],
  ];
  socket.write(`${lines.join("\r\n")}\r\n\r\n${begins}`);
  await sleep(200);
  return socket;
}
/** One of each kind of change, that can be sent again exactly as it was. */
async function round(base: Awaited<ReturnType<typeof newBase>>, name: string) {
  const { id: undoes } = await base.edit(setDeal(2)),
    revision = await base.revision();
  const post = (who: "page" | "agent", path: string, body: object) => (signal?: AbortSignal) =>
    program.fetch(path, {
      method: "POST",
      headers: {
        ...(who === "page"
          ? { Cookie: program.cookie, Origin: program.origin }
          : {
              Authorization: `Bearer ${program.key}`,
              Accept: "application/json, text/event-stream",
            }),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      ...(signal && { signal }),
    });
  const asked = (what: string) => ({
    ...{ revision, says: "Add", edits: [addPerson(`${name} ${what}`)] },
  });
  return {
    names: ["key", "mcp", "page", "v1"].map((what) => `${name} ${what}`),
    sends: [
      post(
        "page",
        `${base.path}/changes`,
        sent(`change ${name}`, revision, [addPerson(`${name} page`)]),
      ),
      post("agent", `${base.v1}/edits`, { ...asked("v1"), changeId: "add-1" }),
      post("agent", `${base.v1}/edits`, { ...asked("key"), operationKey: name }),
      post("agent", "/mcp", {
        ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
        params: {
          name: "edit_base",
          arguments: { base: base.id, ...asked("mcp"), changeId: "add-1" },
        },
      }),
      post("page", `${base.path}/undo`, {
        changeId: `undo of ${name}`,
        session: "session-1",
        undoes,
      }),
      post("agent", `${base.v1}/import`, {
        name: `Table ${name}`,
        csv: "Cup\nBlue\n",
        changeId: "csv-1",
      }),
    ],
  };
}
type Round = Awaited<ReturnType<typeof round>>;
const changesOf = (base: string) =>
  program.rows("SELECT revision, change_id FROM changes WHERE base = $1 ORDER BY revision", [base]);
/** What each of them says when it is sent again. */
const again = ({ sends }: Round): Promise<readonly Reply[]> =>
  Promise.all(
    sends.map(async (send) => {
      const response = await send();
      return { status: response.status, body: await response.json() };
    }),
  );
async function happenedOnce(base: Awaited<ReturnType<typeof newBase>>, rounds: readonly Round[]) {
  expect(await base.texts()).toEqual(["Ada", ...rounds.flatMap(({ names }) => names)].toSorted());
  expect(await base.deal()).toBe(1);
  // Two tables from the start, and one from the file of each round.
  expect(Object.values((await base.read()).base.tables)).toHaveLength(2 + rounds.length);
}

test("a program that is killed at any moment loses no change that was answered and doubles none", async () => {
  const base = await newBase(program.page.bind(program)),
    rounds: Round[] = [];
  for (const [at, wait] of [5, 40].entries()) {
    const next = await round(base, `Killed ${at}`);
    rounds.push(next);
    const answered = next.sends.map(async (send) => {
      const response = await send();
      return { status: response.status, body: await response.json() };
    });
    const all = Promise.allSettled(answered);
    await sleep(wait);
    await program.kill();
    const before = await all,
      kept = new Set((await changesOf(base.id)).map(({ revision }) => Number(revision)));
    await program.again();
    // Nothing is there in part: the revisions have no gap, and the last one is that of the base.
    expect([...kept]).toEqual(Array.from({ length: kept.size }, (_, at) => at + 1));
    expect(await base.revision()).toBe(kept.size);
    const after = await again(next);
    for (const [index, one] of before.entries()) {
      expect(after[index]?.status).toBe(200);
      if (one.status === "fulfilled") expect(after[index]).toEqual(one.value);
    }
  }
  await happenedOnce(base, rounds);
  expect(await base.revision()).toBe(1 + rounds.length * 7);
});

test("SIGTERM ends it at once with code 0, also with open pages", async () => {
  const base = await newBase(page),
    lines = await Promise.all(
      [1, 2, 3].map(async () =>
        listenTo(await program.fetch(`${base.path}/live`, { headers: { Cookie: program.cookie } })),
      ),
    );
  await base.edit(setDeal(2));
  for (const { revisions } of lines) await expect.poll(revisions).toEqual([1, 2]);
  const { code, took } = await program.stop();
  expect(code).toBe(0);
  // Nothing goes on that it would have to wait for.
  expect(took).toBeLessThan(8 * second);
  // The connections end, and nothing tells the pages to give up: they come back by themselves.
  for (const { ended, kinds } of lines) {
    await ended;
    expect(kinds()).not.toContain("closed");
  }
  await expect(program.fetch("/healthz")).rejects.toThrow();
  await program.again();
  expect(await base.deal()).toBe(2);
});
test("a change of which half has come when SIGTERM does is taken, answered and kept", async () => {
  const base = await newBase(page);
  const body = JSON.stringify(sent("change-half", await base.revision(), [setDeal(7)])),
    socket = await half(`${base.path}/changes`, body.length, body.slice(0, 20), program.cookie);
  let answer = "";
  socket.on("data", (part) => {
    answer += String(part);
  });
  const ended = once(socket, "close"),
    stopped = program.stop();
  // Nobody new comes in, and who was here before is heard.
  await expect
    .poll(() =>
      program.fetch("/healthz").then(
        () => "open",
        () => "shut",
      ),
    )
    .toBe("shut");
  socket.write(body.slice(20));
  await ended;
  expect(answer).toMatch(/^HTTP\/1\.1 200 /);
  expect((await stopped).code).toBe(0);
  await program.again();
  expect(await base.deal()).toBe(7);
});
test("the log says that somebody went away in the middle, without the secret in the address", async () => {
  for (const path of ["/v1/hooks/a_1/w_1/very-secret-words", "/api/views/very-secret-words/open"])
    (await half(path, 100, '{"password":')).destroy();
  await expect.poll(() => program.said).toContain("POST /api/views/... failed:");
  await expect.poll(() => program.said).toContain("POST /v1/hooks/a_1/w_1/... failed:");
  expect(program.said).not.toContain("very-secret-words");
  expect((await program.fetch("/healthz")).status).toBe(200);
});
