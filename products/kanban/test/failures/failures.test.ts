/** What goes wrong with every server one day. `tried` says how Kanban is tried, and what is left out and why. */
import { Database } from "@miso-agent-stack/database/effect";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { failureTests, type Thing, type World } from "@miso-agent-stack/testing/failures";
import { Effect, Layer } from "effect";
import { describe, test } from "vitest";
import type { Event, Notice } from "../../src/model.js";
import { MIGRATIONS } from "../../src/schema.js";

/** How many steps the database of the last release has run. */
const RELEASED = 1;

let projects = 0;
const newProject = async ({ call }: World): Promise<Thing> => {
  const project = `P${Date.now().toString(36).toUpperCase()}${projects++}`;
  const { revision } = await call("commit", {
    project,
    edits: [
      { type: "createProject", name: "Web" },
      { type: "create", fields: { title: "First" } },
    ],
  });
  return { project, revision, task: `${project}-1` };
};
const aProject = {
  on: newProject,
  input: ({ project }: Thing) => ({ project }),
};
/** Bob tells Anna of something, who can then mark it read. */
const aNotice = async (world: World): Promise<Thing> => {
  const { call, callers, more } = world;
  const { project, task } = await newProject(world);
  const fields = { assignee: more.anna };
  const edits = [{ type: "update", task, fields }];
  await call("commit", { project, edits }, callers.losing);
  const { items } = await call("inbox", {});
  return { through: items[0].id };
};

const tests = failureTests({
  program: new URL("program.ts", import.meta.url),
  database: testDatabase,
  actions: {
    projects: { input: () => ({}) },
    workspace: { input: () => ({}) },
    members: { input: () => ({ text: "Anna" }) },
    inbox: { input: () => ({}) },
    search: { input: () => ({ filter: { text: "First" } }) },
    project: aProject,
    metrics: aProject,
    history: aProject,
    task: {
      on: newProject,
      input: ({ project, task }) => ({ project, task }),
    },
    commit: {
      on: newProject,
      input: ({ project, revision, task }, text) => ({
        project,
        expectedRevision: revision,
        requestId: text,
        edits: [{ type: "comment", task, body: text }],
      }),
      async happened({ call }, { project }, text) {
        const { items } = await call("history", { project });
        const events: Event[] = items;
        return events
          .flatMap(({ edits }) => edits)
          .filter(({ action }) => action.type === "comment" && action.body === text).length;
      },
      behind: ["conflict"],
    },
    markRead: {
      on: aNotice,
      input: ({ through }) => ({ through }),
      apart: "It marks only the notices of whoever asks.",
      async happened({ call }, { through }) {
        const { items } = await call("inbox", {});
        const notices: Notice[] = items;
        return notices.filter(({ id, seen }) => id === through && seen).length;
      },
    },
  },
  losing: {
    take: ({ tell }) => tell("leave"),
    restore: ({ tell }) => tell("come"),
    underWay: "Agent Access says who is a member, and is asked once per request.",
  },
  programs: "Kanban starts no other programs.",
  queue: "Kanban does everything while somebody waits for it.",
  released: (url) =>
    Effect.runPromise(
      Effect.scoped(
        Layer.build(
          Database.layer({
            url,
            name: "kanban",
            migrations: MIGRATIONS.slice(0, RELEASED),
          }),
        ),
      ),
    ),
});
// Each has a server and a database of its own, and mostly waits.
describe("what goes wrong one day", { concurrent: true }, () => {
  for (const { name, options, run } of tests) test(name, options, run);
});
