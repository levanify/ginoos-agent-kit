/** What every panel that is made with `panelPage` does, shown with the smallest one: a note that can be changed. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { runInNewContext } from "node:vm";
import { type Browser, chromium, type FrameLocator } from "playwright";
import { panelPage } from "../src/page.ts";
import { showPanel, type ToolCall } from "../src/testing.ts";

const SCRIPT = `
const read = () => data("read_note", args);
let note;
async function display(next) {
  note = next;
  heading.textContent = note.title;
  const field = draft("Text", note.text);
  const save = async () => {
    await edit("edit_note", { ...args, revision: note.revision, text: field.value }, read);
    dirty = false;
    await display(await read());
  };
  draw(row(field, button("Save", save, "main")));
  say("Revision " + note.revision);
}
boot(async (text) => {
  await display(JSON.parse(text));
  watch(read, async (now) => { if (stale || blank || now.revision !== note.revision) await display(now); });
}, async () => display(await read()));
`;
test("The types promise only what the script of a panel finds in its page", () => {
  const read = (name: string) =>
    readFileSync(new URL(`../assets/${name}`, import.meta.url), "utf8");
  const promised = [...read("bridge.d.ts").matchAll(/^declare (?:const|let|function) (\w+)/gm)];
  const names = promised.map(([, name]) => name);
  assert.ok(names.includes("boot"));
  const inPage = (script: string) => {
    const document = { getElementById: () => null, querySelector: () => null };
    runInNewContext(`${read("bridge.js")}\n${script};`, { document });
  };
  inPage(names.join(";\n"));
  assert.throws(() => inPage("notThere"), /notThere is not defined/);
});

const page = panelPage("agent-notes", "Notes <1>", SCRIPT);
const answer = (value: object) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const refusal = (kit: object) => ({
  ...{ isError: true, content: [{ type: "text", text: "Refused: no" }], _meta: { kit } },
});

let browser: Browser;
before(async () => {
  browser = await chromium.launch({
    ...(process.env.CHROMIUM && { executablePath: process.env.CHROMIUM }),
  });
});
after(() => browser.close());

/** `instead` can answer before the product does. */
async function open(
  check: (frame: FrameLocator, calls: ToolCall[]) => Promise<void>,
  instead: (call: ToolCall, count: number) => unknown = () => undefined,
  html = page.contents.text,
) {
  const tab = await browser.newPage();
  tab.setDefaultTimeout(9_000);
  const errors: string[] = [];
  tab.on("pageerror", ({ message }) => errors.push(message));
  let note = { title: "Plan", text: "First", revision: 1 };
  const saved = new Set<unknown>();
  const calls: ToolCall[] = [];
  const callTool = (call: ToolCall) => {
    calls.push(call);
    const { changeId, text } = call.arguments;
    if (call.name.endsWith("edit_note") && !saved.has(changeId)) {
      const other = instead(call, calls.length);
      if (other !== undefined && other !== "lost after saving") return other;
      saved.add(changeId);
      note = { ...note, text: String(text), revision: note.revision + 1 };
      if (other) return "lost";
    }
    return instead(call, calls.length) ?? answer(note);
  };
  const args = { note: "n_1" };
  await showPanel(tab, { html, args, result: answer(note), callTool });
  try {
    await check(tab.frameLocator("iframe"), calls);
    assert.deepEqual(errors, []);
  } finally {
    await tab.close();
  }
}
const field = (frame: FrameLocator) => frame.getByLabel("Text");
const save = (frame: FrameLocator) => frame.getByRole("button", { name: "Save" }).click();

describe("A panel", { concurrency: 4 }, () => {
  test("has a safe name, and an address that changes with the page", () => {
    assert.match(page.contents.text, /<title>Notes &#60;1&#62;<\/title>/);
    assert.match(page.resource.uri, /^ui:\/\/agent-notes\/[0-9a-f]{16}\.html$/);
    assert.notEqual(panelPage("agent-notes", "Notes", SCRIPT).resource.uri, page.resource.uri);
    assert.throws(() => panelPage("a", "A", "</script>"), /cannot hold/);
  });

  test("shows and saves, with the names that tools have where it is", async () => {
    const inKit = `<meta name="agent-kit-tools" content="notes_">${page.contents.text}`;
    for (const [html, prefix] of [
      [page.contents.text, ""],
      [inKit, "notes_"],
    ] as const)
      await open(
        async (frame, calls) => {
          await field(frame).fill("Second");
          await save(frame);
          await frame.getByText("Revision 2").waitFor();
          assert.deepEqual([...new Set(calls.map(({ name }) => name))].sort(), [
            `${prefix}edit_note`,
            `${prefix}read_note`,
          ]);
        },
        undefined,
        html,
      );
  });

  test("sends a change whose answer was lost as the same change again", async () => {
    let lose = true;
    await open(
      async (frame, calls) => {
        await field(frame).fill("Second");
        await save(frame);
        await frame.getByText(/Connection unavailable/).waitFor();
        await field(frame).fill("Second");
        lose = false;
        await save(frame);
        await frame.getByText("Revision 2").waitFor();
        const edits = calls.filter(({ name }) => name === "edit_note");
        assert.equal(edits.length, 2);
        assert.equal(edits[0]?.arguments.changeId, edits[1]?.arguments.changeId);
      },
      ({ name }) => (name === "edit_note" && lose ? "lost after saving" : undefined),
    );
  });

  test("keeps what somebody typed when the request was wrong", async () => {
    await open(
      async (frame) => {
        await field(frame).fill("Second");
        await save(frame);
        await frame.getByText("Refused: no").waitFor();
        assert.equal(await field(frame).inputValue(), "Second");
      },
      ({ name }) => (name === "edit_note" ? refusal({ refused: "request" }) : undefined),
    );
  });

  test("empties itself when access is gone, and hands back what was typed", async () => {
    await open(
      async (frame) => {
        await field(frame).fill("My own words");
        await save(frame);
        await frame.getByText("Not saved: My own words").waitFor();
        assert.equal(await field(frame).count(), 0);
      },
      () => refusal({}),
    );
  });
});
