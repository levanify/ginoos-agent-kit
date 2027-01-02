/** What Studio and the panel decide, without a browser: what happened goes in, the new state and the requests come out. */
import assert from "node:assert/strict";
import { must } from "@miso-agent-stack/testing";
import { test } from "vitest";
import * as panel from "../public/panel-state.ts";
import * as studio from "../public/studio/state.ts";
import { update } from "../public/studio/update.ts";
import type { Cut, Video } from "../src/cut.ts";
import { cutOf } from "./services.ts";

const film = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const texts = ["One", "Two", "Three"].map((text) => ({ text, seconds: 3 }));
const saved = (revision: number, changes: object = {}, id = film): Video => ({
  ...cutOf({ title: "Film", scenes: texts, ...changes }),
  ...{ id, revision, updated: "2027-01-01T00:00:00.000Z" },
});
const texted = ({ scenes }: Cut) => scenes.map((shot) => ("text" in shot ? shot.text : ""));

/** Sends messages to Studio one after the other. Gives the state and what the last one asked for. */
function studioAfter(messages: readonly studio.Message[], model = studio.empty) {
  let commands: readonly studio.Command[] = [];
  for (const message of messages) [model, commands] = update(model, message);
  return { model, commands };
}
const readOf = (
  project: Video,
  role: studio.Opened["role"] = "owner",
  own?: studio.Own,
): studio.Message => ({
  ...{ is: "read", video: project.id, own },
  now: { project, media: [], comments: [], role },
});
const done = { is: "done" } as const;
/** Studio with a film of three shots, where nothing is under way. */
const shown = (project = saved(1), role?: studio.Opened["role"]) =>
  studioAfter([{ is: "first", video: project.id }, readOf(project, role), done]).model;
const asks = (ask: studio.Ask, canWait = false): studio.Message => ({ is: "ask", ask, canWait });
const typed: studio.Message = { is: "typed", name: "text", value: "Better" };
const saveOf = (commands: readonly studio.Command[]) =>
  must(commands.find((command) => command.do === "save"));

test("Studio saves what is typed for the clip, and drops the draft only when it is saved", () => {
  const { model, commands } = studioAfter([typed, asks({ is: "applied" })], shown());
  const command = saveOf(commands);
  assert.deepEqual(
    { route: command.route, revision: command.body.revision, next: command.next },
    { route: "/edits", revision: 1, next: { track: "scenes", index: 0 } },
  );
  assert.equal(texted(cutOf({ title: "Film", scenes: command.body.scenes }))[0], "Better");
  assert.ok(studio.isUnsaved(model), "The server has not answered yet");

  const answer = { is: "saved", command, project: saved(2) } as const;
  assert.equal(studio.isUnsaved(studioAfter([answer], model).model), false);
  // Somebody types on while the change is on its way.
  const later = studioAfter([{ is: "typed", name: "text", value: "Best" }, answer], model).model;
  assert.deepEqual(studio.typedClip(later), { text: "Best" });
});

test("Studio asks before it gives up what is typed, and does the rest only after a yes", () => {
  const start = studioAfter([typed], shown()).model;
  const leaving: studio.Ask[] = [
    { is: "chosen", selection: { track: "scenes", index: 1 } },
    { is: "dropped", selection: { track: "scenes", index: 0 }, at: 5 },
    { is: "add", track: "scenes", clip: { text: "New", seconds: 3 } },
    { is: "restore", from: 1 },
    { is: "open", video: other },
    ...(["split", "duplicate", "remove", "reload"] as const).map((is) => ({ is })),
  ];
  for (const ask of leaving) {
    const { model, commands } = studioAfter([{ is: "sought", time: 1 }, asks(ask)], start);
    const [question, ...more] = commands;
    assert.ok(question?.do === "confirm" && more.length === 0, ask.is);
    assert.ok(studio.isUnsaved(model), `${ask.is} gave the draft up before the answer`);
    const agreed = studioAfter([question.yes], model);
    assert.equal(studio.isUnsaved(agreed.model), false, ask.is);
    assert.ok(agreed.commands.length > 0 && agreed.commands[0]?.do !== "confirm", ask.is);
  }
  const { commands } = studioAfter([asks({ is: "export" })], start);
  assert.deepEqual(commands, [], "An export would leave out what is typed");
});

test("Studio does one thing at a time, and what must not get lost waits for its turn", () => {
  const busy = studioAfter(
    [asks({ is: "split" })],
    studioAfter([{ is: "sought", time: 1 }], shown()).model,
  );
  assert.equal(saveOf(busy.commands).route, "/cuts");
  assert.deepEqual(studioAfter([asks({ is: "split" })], busy.model), {
    model: busy.model,
    commands: [],
  });

  const open = { is: "open", video: other } as const;
  const waiting = studioAfter([asks(open, true)], busy.model);
  assert.deepEqual(waiting.commands, []);
  const { model, commands } = studioAfter([done], waiting.model);
  assert.equal(model.isBusy, false);
  assert.deepEqual(commands, [{ do: "tell", message: { is: "ask", ask: open } }]);
});

test("Studio leaves the clock alone while something is under way", () => {
  const model = shown();
  const first = studioAfter([{ is: "tick" }], model);
  assert.deepEqual(first.commands[0], { do: "status", video: film });
  assert.deepEqual(studioAfter([{ is: "tick" }], first.model).commands, [], "One look at a time");
  assert.deepEqual(studioAfter([{ is: "tick" }], { ...model, isBusy: true }).commands, []);

  const problem = (status: number, video = film) =>
    studioAfter([{ is: "checked", video, problem: { text: "Gone", status } }], first.model);
  for (const status of [403, 404]) assert.deepEqual(problem(status).commands, [{ do: "leave" }]);
  assert.deepEqual(problem(500).model.status, { text: "Gone", isError: true });
  assert.equal(problem(404, other).commands.length, 0, "Somebody opened another film since");
});

test("Studio never goes back to an older cut or to a film that nobody wants to see now", () => {
  const model = shown(saved(3));
  for (const late of [readOf(saved(2)), readOf(saved(9, {}, other))])
    assert.deepEqual(studioAfter([late], model), { model, commands: [] });
  const failed = studioAfter(
    [asks({ is: "open", video: other }), { is: "done", problem: "Not found" }],
    model,
  ).model;
  assert.equal(failed.wanted, film);
  assert.deepEqual(failed.status, { text: "Not found", isError: true });
});

test("Studio keeps the cut while a typed clip would lose its place, and says so", () => {
  const start = studioAfter([typed], shown()).model;
  const gone = saved(2, { scenes: texts.slice(1) });
  const kept = studioAfter([readOf(gone)], start).model;
  assert.equal(kept.opened?.project.revision, 1);
  assert.equal(kept.status.isError, true);
  assert.deepEqual(studio.typedClip(kept), { text: "Better" });
  // The clip moved, so the draft goes with it.
  const turned = studioAfter([readOf(saved(2, { scenes: [...texts].reverse() }))], start).model;
  assert.deepEqual(turned.selection, { track: "scenes", index: 2 });
  assert.deepEqual(studio.typedClip(turned), { text: "Better" });
});

test("Studio reads a newer cut by itself, but not below somebody who is working", () => {
  const news = {
    is: "status",
    video: film,
    revision: 2,
    status: "unrendered",
    isTitling: false,
  } as const;
  const model = shown();
  assert.equal(studioAfter([news], model).commands[0]?.do, "read");
  const working = [
    studioAfter([{ ...news, isTitling: true }], model),
    ...[{ isPlaying: true }, { isBusy: true }].map((now) =>
      studioAfter([news], { ...model, ...now }),
    ),
    studioAfter([typed, news], model),
  ];
  for (const { commands, model } of working) {
    assert.deepEqual(commands, []);
    assert.match(model.status.text, /New revision available/);
  }
});

test("Studio offers a viewer no change, whatever is pressed", () => {
  const model = studioAfter([{ is: "sought", time: 1 }], shown(saved(1), "viewer")).model;
  const changes: studio.Ask[] = [
    { is: "add", track: "scenes", clip: { text: "New", seconds: 3 } },
    { is: "upload", files: [] },
    ...(["split", "duplicate", "remove"] as const).map((is) => ({ is })),
  ];
  for (const ask of changes) assert.deepEqual(studioAfter([asks(ask)], model).commands, [], ask.is);
});

test("Studio puts a subtitle only where there is room", () => {
  const cues = [
    { text: "First", start: 0, seconds: 2 },
    { text: "Second", start: 3, seconds: 1 },
  ];
  const at = (time: number) =>
    studioAfter(
      [
        { is: "sought", time },
        asks({ is: "add", track: "subtitles", clip: { text: "New", seconds: 2 } }),
      ],
      shown(saved(1, { subtitles: cues })),
    );
  const command = saveOf(at(2.25).commands);
  assert.deepEqual(command.next, { track: "subtitles", index: 1 });
  const subtitles = [cues[0], { text: "New", start: 2.25, seconds: 0.75 }, cues[1]];
  assert.deepEqual(command.body, { revision: 1, subtitles });
  for (const time of [1, 2.95, 3.5]) {
    const { model, commands } = at(time);
    assert.deepEqual(
      [commands, model.status.text],
      [[], "Move the playhead to a gap between subtitles."],
    );
  }
});

const panelOpened = (project: Video, isAsked = false): panel.Message => ({
  ...{ is: "opened", isAsked },
  now: { project, media: [], comments: [], role: "owner", url: "https://video.test/studio" },
});
function panelAfter(messages: readonly panel.Message[], model = panel.empty) {
  let commands: readonly panel.Command[] = [];
  for (const message of messages) [model, commands] = panel.update(model, message);
  return { model, commands };
}

test("the panel takes drafts and the playhead along with their shots", () => {
  const start = panelAfter([
    panelOpened(saved(1)),
    { is: "sought", time: 4 },
    { is: "typed", draft: { caption: "Second" } },
  ]).model;
  assert.equal(start.index, 1);

  const { model, commands } = panelAfter([{ is: "moved", by: 1 }], start);
  const [command] = commands;
  assert.ok(command?.do === "cut");
  assert.deepEqual(command.operation, { op: "move", index: 1, to: 2 });
  const project = saved(2, { scenes: [texts[0], texts[2], texts[1]] });
  const moved = panelAfter([{ is: "cut", command, project }], model);
  assert.deepEqual([moved.model.index, moved.model.time], [2, 7]);
  assert.equal(panel.fields(moved.model)?.caption, "Second");
  assert.deepEqual(moved.commands, [{ do: "open", video: film, isAsked: false }]);

  // Somebody else took the shot away: the cut stays until Refresh is pressed.
  const gone = saved(2, { scenes: [texts[0], texts[2]] });
  const kept = panelAfter([panelOpened(gone)], start);
  assert.equal(kept.model.opened?.project.revision, 1);
  assert.equal(panel.fields(kept.model)?.caption, "Second");
  const asked = panelAfter([panelOpened(gone, true)], start);
  assert.equal(asked.model.opened?.project.revision, 2);
  assert.equal(asked.model.drafts.size, 0);
});

test("the panel shows a frame only for the moment and the cut that it was made for", () => {
  const ready = { is: "status", asked: 1, revision: 1, status: "ready" } as const;
  const { model, commands } = panelAfter([panelOpened(saved(1)), { is: "sought", time: 4 }, ready]);
  const [command] = commands;
  assert.ok(command?.do === "frame");
  const framed = { is: "framed", command, picture: "data:image/jpeg;base64,AA==" } as const;
  assert.equal(panelAfter([framed], model).model.picture, framed.picture);
  assert.equal(panelAfter([{ is: "sought", time: 5 }, framed], model).model.picture, null);
  assert.equal(panelAfter([panelOpened(saved(2)), framed], model).model.picture, null);

  const status = (message: object) => panelAfter([{ ...ready, ...message }], model);
  assert.deepEqual(status({ status: "rendering" }).commands, [{ do: "wait" }]);
  assert.match(status({ revision: 2 }).model.status, /Refresh to load it/);
});

test("the panel empties the note only when it is the one that was added", () => {
  const noted = (text: string) => ({ is: "noted", text }) as const;
  const { model, commands } = panelAfter([
    panelOpened(saved(1)),
    noted("Brighter"),
    { is: "posted" },
  ]);
  assert.deepEqual(commands, [
    { do: "comment", video: film, revision: 1, at: 0, body: "Brighter" },
  ]);
  const answer = { is: "commented", body: "Brighter" } as const;
  assert.equal(panelAfter([answer], model).model.note, "");
  assert.equal(panelAfter([noted("Darker"), answer], model).model.note, "Darker");
  assert.deepEqual(panelAfter([noted("  "), { is: "posted" }], model).commands, []);
});
