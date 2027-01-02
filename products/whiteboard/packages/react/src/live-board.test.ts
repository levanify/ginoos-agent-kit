import { board, OpenArtifact } from "@agent-whiteboard/engine";
import { afterEach, expect, test, vi } from "vitest";
import { LiveBoard } from "./live-board.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Line {
  onmessage: ((event: { readonly data: string }) => void) | undefined;
  onerror: (() => void) | undefined;
}
/** A server with one board. `hold` keeps back the answers to undo until it is let go. */
async function open() {
  const file = new OpenArtifact(board, board.empty("Board")),
    snapshot = new TextDecoder().decode(file.save()),
    changes: { id: string; recorded: { undo: never } }[] = [];
  let held = Promise.resolve(),
    arrives = (): void => undefined;
  const undoArrives = new Promise<void>((resolve) => {
    arrives = resolve;
  });
  const lines: Line[] = [];
  const answers: Record<string, (body: never) => unknown> = {
    me: () => ({ person: { id: "u_me", name: "Me" } }),
    b: () => ({ title: "Board", role: "owner", revision: 0, snapshot }),
    changes: ({ edits, ...sent }: { edits: never; changeId: string; says: string }) =>
      save(sent, edits, "person"),
    undo: async ({ changeId, undoes }: { changeId: string; undoes: string }) => {
      arrives();
      await held;
      const was = changes.find((one) => one.id === undoes);
      return save(
        { changeId, says: "Undo", undoes: [undoes] },
        was?.recorded.undo as never,
        "undo",
      );
    },
  };
  function save(sent: object, edits: never, from: "person" | "undo") {
    const now = new Date().toISOString(),
      recorded = file.accept(edits, { now, fresh: "no" }, {}, from);
    if ("refusal" in recorded) throw new Error(recorded.refusal.message);
    const revision = changes.length + 1,
      who = { by: "u_me", byName: "Me", via: "web", session: "s", at: now, undoes: [] };
    const change = { ...who, ...sent, id: `h_${revision}`, revision, recorded };
    changes.push(change as never);
    return { change };
  }
  vi.stubGlobal(
    "EventSource",
    class implements Line {
      static readonly CLOSED = 2;
      readonly readyState = 2;
      onmessage: Line["onmessage"];
      onerror: Line["onerror"];
      constructor() {
        lines.push(this);
      }
      readonly close = () => undefined;
    },
  );
  vi.stubGlobal("fetch", async (address: string, init?: { body?: string }) => {
    const body = await answers[address.replace(/\?.*/, "").split("/").at(-1) ?? ""]?.(
      JSON.parse(init?.body ?? "{}") as never,
    );
    return new Response(JSON.stringify(body));
  });
  const live = await LiveBoard.open("b");
  const add = (label: string) => {
    const box = { x: 0, y: 0, width: 100, height: 100 };
    expect(
      live.edit(
        [{ edit: "addFrame", id: `b_${label}`, label, ...box, clip: true }],
        `Add ${label}`,
      ),
    ).toBeUndefined();
  };
  const elsewhere = (id: string, label: string) => {
    const box = { x: 0, y: 0, width: 100, height: 100 };
    const made = file.request(
      [{ edit: "addFrame", id: `b_${label}`, label, ...box, clip: true }],
      {
        ids: { next: () => "x" },
        author: "u_me",
        now: "2026-01-01T00:00:00Z",
        upload: () => undefined,
      },
      { now: "2026-01-01T00:00:00Z", fresh: "no" },
    );
    if ("refusal" in made) throw new Error(made.refusal.message);
    const who = {
      by: "u_me",
      byName: "Me",
      via: "web",
      session: "restore",
      at: "2026-01-01T00:00:00Z",
      undoes: [],
    };
    const change = {
      ...who,
      id,
      changeId: id,
      says: "Restore",
      revision: changes.length + 1,
      recorded: made,
    };
    changes.push(change as never);
    lines.at(-1)?.onmessage?.({ data: JSON.stringify({ kind: "changed", change }) });
  };
  return {
    elsewhere,
    answers,
    undoArrives,
    lines,
    live,
    add,
    labels: () => [...live.view().reader.frames.values()].map((frame) => frame.label),
    hold: () => {
      let go = () => undefined as undefined;
      held = new Promise((done) => {
        go = () => done() as undefined;
      });
      return () => go();
    },
  };
}
const isSaved = (live: LiveBoard) => vi.waitFor(() => expect(live.view().waiting).toBe(0));

test("An undo that is on its way can be redone at once, however slow the server is", async () => {
  const { live, add, labels, hold } = await open();
  add("One");
  await isSaved(live);
  const answer = hold();
  void live.undo();
  expect(live.view().canRedo).toBe(true);
  const redone = live.redo();
  answer();
  await redone;
  expect(labels()).toEqual(["One"]);
  expect(live.view()).toMatchObject({ canUndo: true, canRedo: false });
  live.close();
});

test("What is done while an undo is on its way can still be undone, and leaves nothing to redo", async () => {
  const { live, add, labels, hold, undoArrives } = await open();
  add("One");
  add("Two");
  await isSaved(live);
  const answer = hold(),
    undone = live.undo();
  await undoArrives;
  add("Three");
  await isSaved(live);
  answer();
  await undone;
  expect(labels()).toEqual(["One", "Three"]);
  expect(live.view().canRedo).toBe(false);
  await live.undo();
  expect(labels()).toEqual(["One"]);
  await live.redo();
  expect(labels()).toEqual(["One", "Three"]);
  live.close();
});

test("An undo takes back what was there when it was pressed, not what is made while it waits", async () => {
  const { live, add, labels, hold, undoArrives } = await open();
  for (const label of ["One", "Two", "Three"]) add(label);
  await isSaved(live);
  const answer = hold(),
    undone = [live.undo(), live.undo()];
  await undoArrives;
  add("Four");
  await isSaved(live);
  answer();
  await Promise.all(undone);
  expect(labels()).toEqual(["One", "Four"]);
  await live.undo();
  expect(labels()).toEqual(["One"]);
  live.close();
});

test("A version that was brought back is the next thing that undo takes back, and redo does again", async () => {
  const { live, add, labels, elsewhere } = await open();
  add("One");
  await isSaved(live);
  elsewhere("h_restore", "Old");
  live.adopt("h_restore");
  await live.undo();
  expect(labels()).toEqual(["One"]);
  await live.redo();
  expect(labels()).toEqual(["One", "Old"]);
  live.close();
});

test("A change can be taken back by its name after newer ones", async () => {
  const { live, add, labels, elsewhere } = await open();
  elsewhere("h_restore", "Old");
  live.adopt("h_restore");
  add("New");
  await isSaved(live);
  await live.undo("h_restore");
  expect(labels()).toEqual(["New"]);
  await live.undo();
  expect(labels()).toEqual([]);
  live.close();
});

test("What this person has seen comes from the server, and what they see now is sent and stays when it fails", async () => {
  const { live, add, answers } = await open();
  answers["seen-comments"] = () => ({ ids: ["m_1"] });
  const before = live.view().seen;
  expect(before?.has("m_2") ?? false).toBe(false);
  live.markSeen(["m_2"]);
  expect(live.view().seen?.has("m_2")).toBe(true);
  await vi.waitFor(() => expect([...(live.view().seen ?? [])].toSorted()).toEqual(["m_1", "m_2"]));
  answers["seen-comments"] = () => ({ message: "Down" });
  live.markSeen(["m_3"]);
  // What is sent after it has its answer, so it has its own too.
  add("One");
  await isSaved(live);
  expect(live.view().seen?.has("m_3")).toBe(true);
  live.close();
});

/** The next request never ends, unless the page gives it up. */
function stuckOnce() {
  const limit = AbortSignal.timeout,
    usual = globalThis.fetch,
    stuck: string[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => limit(20));
  vi.stubGlobal("fetch", (address: string, init?: RequestInit) => {
    if (stuck.length > 0) return usual(address, init);
    stuck.push(address);
    return new Promise((_, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
    );
  });
  return stuck;
}
test("A change that the server never answers is sent again", async () => {
  const { live, add, labels } = await open(),
    stuck = stuckOnce();
  add("One");
  await vi.waitFor(() => expect(live.view().waiting).toBe(0), { timeout: 3_000 });
  expect(stuck).toHaveLength(1);
  expect(labels()).toEqual(["One"]);
  live.close();
});
test("A page whose line broke connects again, also when the server says nothing at first", async () => {
  const { live, lines } = await open();
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const stuck = stuckOnce();
  lines[0]?.onerror?.();
  await vi.advanceTimersByTimeAsync(5_000);
  vi.useRealTimers();
  expect(stuck).toHaveLength(1);
  await vi.waitFor(() => expect(lines).toHaveLength(2), { timeout: 3_000 });
  live.close();
});
