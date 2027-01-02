/** What the parts put on a page. Hosts style the names of the classes, so those are a promise. Clicks are tried in the products. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup as drawn } from "react-dom/server";
import { ChooseFiles, DropFiles, Form, partsWith, pressWith, Wrong } from "../dist/index.js";

const nothing = () => undefined;
let language: "en" | "de" = "en";
const { Icon, IconPress, Press } = pressWith({ plus: "M8 3v10M3 8h10" });
const { AgentKeys, CopyField, Dialog, Mishap } = partsWith(() => ({
  close: language === "en" ? "Close" : "Schließen",
  copy: "Copy",
  copied: "Copied",
  broken: { title: "Broken", about: "It is saved", again: "Again" },
  agents: {
    title: "Agents",
    about: "May read",
    address: "Address",
    signsIn: "Signs in",
    key: "Key",
    mine: "My agents",
  },
}));

test("a button says its name once, and a screen reader hears the whole one", () => {
  assert.equal(
    drawn(h(Press, { says: "Delete", whole: "Delete Plans", look: "danger", onPress: nothing })),
    '<button type="button" class="ao-press" data-look="danger" aria-label="Delete Plans">Delete</button>',
  );
  const plus =
    '<svg class="ao-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"></path></svg>';
  assert.equal(drawn(h(Icon, { name: "plus" })), plus);
  assert.equal(
    drawn(h(Press, { says: "Add", icon: "plus", on: false, off: true, onPress: nothing })),
    `<button type="button" class="ao-press" data-look="quiet" disabled="" aria-pressed="false">${plus}Add</button>`,
  );
  assert.equal(
    drawn(h(IconPress, { says: "Add", icon: "plus", onPress: nothing })),
    `<button type="button" class="ao-press" title="Add" aria-label="Add">${plus}</button>`,
  );
});

test("files are asked for with a button, and the field right behind it is hidden", () => {
  const field = (more: string) =>
    `<input type="file" hidden="" aria-label="Choose a picture" accept="image/*"${more}/>`;
  const wish = { says: "Choose a picture", accept: "image/*", onFiles: nothing };
  assert.equal(
    drawn(h(ChooseFiles, { ...wish, shown: "Choose", chosen: "cat.png", camera: true })),
    `<span class="ao-choose-file"><button type="button" class="ao-press" data-look="plain">Choose</button>${field(' capture="environment"')}<span class="ao-chosen-file">cat.png</span></span>`,
  );
  assert.equal(
    drawn(h(DropFiles, { ...wish, hint: "or drop it here", many: true })),
    `<button type="button" class="ao-drop-files"><b>Choose a picture</b><span>or drop it here</span></button>${field(' multiple=""')}`,
  );
});

test("the words are asked for each time, because the language can change while a page is open", () => {
  const dialog = () => drawn(h(Dialog, { title: "Share", close: nothing, children: "Who?" }));
  assert.equal(
    dialog(),
    '<dialog class="ao ao-question" aria-label="Share"><div class="aw-row"><h2>Share</h2><span class="ao-spread"></span><button type="button" class="ao-press">Close</button></div>Who?</dialog>',
  );
  language = "de";
  assert.match(dialog(), />Schließen</);
  language = "en";
});

test("an agent is connected with a key where one person works, and by signing in elsewhere", () => {
  const keys = (key: string | null, page: string | null) =>
    drawn(
      h(AgentKeys, {
        name: "agent-notes",
        server: { address: "https://notes.example.com/mcp", key, page },
        error: undefined,
        close: nothing,
      }),
    );
  const command = "claude mcp add --transport http agent-notes https://notes.example.com/mcp";
  const alone = keys("secret", null);
  assert.ok(alone.includes(`value="${command} --header &quot;Authorization: Bearer secret&quot;"`));
  assert.ok(!alone.includes("Signs in") && !alone.includes("My agents"));
  const shared = keys(null, "https://access.example.com/agents");
  assert.ok(shared.includes(`value="${command}"`) && shared.includes("<p>Signs in</p>"));
  assert.ok(
    shared.includes(
      '<a href="https://access.example.com/agents" target="_blank" rel="noreferrer">My agents</a>',
    ),
  );
  const waiting = { name: "agent-notes", server: undefined, error: "No answer", close: nothing };
  assert.match(
    drawn(h(AgentKeys, waiting)),
    /<p>May read<\/p><p role="alert" class="ao-wrong">No answer<\/p><\/dialog>$/,
  );
});

test("the other parts are plain HTML", () => {
  assert.equal(
    drawn(h(Form, { onSend: nothing, children: "Fields" })),
    '<form class="aw-form">Fields</form>',
  );
  assert.equal(drawn(h(Wrong, { error: undefined })), "");
  assert.equal(
    drawn(h(CopyField, { label: "Link", value: "https://example.com" })),
    '<label class="ao-field">Link<span class="aw-row"><input class="ao-input" readOnly="" value="https://example.com"/><button type="button" class="ao-press" data-look="plain">Copy</button></span></label>',
  );
  const broken = (is: boolean): ReactNode => {
    const page = new Mishap({ children: "Page" });
    if (is) page.state = Mishap.getDerivedStateFromError();
    return page.render();
  };
  assert.equal(broken(false), "Page");
  assert.equal(
    drawn(broken(true)),
    '<main class="ao aw-door"><h1>Broken</h1><p role="alert">It is saved</p><button type="button" class="ao-press" data-look="main">Again</button></main>',
  );
});

test("the styles say at their top which colours the product has to set", () => {
  const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const namesIn = (text: string, pattern: RegExp) =>
    new Set([...text.matchAll(pattern)].map(([, name]) => name));
  const [top = "", ...rules] = read("look.css").split("*/");
  assert.deepEqual(
    namesIn(top, /(--[\w-]+)/g),
    namesIn(rules.join("") + read("page.css"), /var\((--[\w-]+)/g),
  );
});
