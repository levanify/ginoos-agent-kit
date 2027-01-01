/**
 * What a visitor does, with the people whom it needs. Every way in asks the directory whether the visitor is a member
 * at this moment, because an identity can be remembered from before they left. `Boards.in` refuses them then. Nothing
 * here is kept for the next request.
 */
import type { Principal } from "@agent-access/client";
import { type Members, People } from "@agent-access/client/effect";
import { Effect, Result } from "effect";
import { Boards } from "./boards.js";
import type { Change, Session } from "./model.js";
import { accessFailures, Forbidden } from "./refusals.js";
import { Visitor } from "./visitor.js";

type Member = Session["members"][number];
/** Agent Access takes at most this many principals in one question. */
const MOST_ASKED = 200;
/** Nobody reads further than this in a directory. */
const MOST_READ = 100_000;
const FIRST = 1000;

const namesOf = (people: readonly Member[]): Member[] =>
  people.map(({ id, name }) => ({ id, name }));
const everybody = (org: string): Principal => `organization:${org}`;
const memberIn =
  (org: string) =>
  (id: string): Principal =>
    `member:${org}:${id}`;

/** An answer for each of them, in the same order. */
const ask = Effect.fn("visit.ask")(function* (
  principals: Principal[],
  offset = 0,
) {
  const people = yield* People;
  const answers = yield* people
    .call("members", { principals, ...(offset ? { offset } : {}) })
    .pipe(Effect.catchTags(accessFailures));
  const found: Members[] = [];
  for (const [i, principal] of principals.entries()) {
    const answer = answers[i];
    if (!answer || answer.principal !== principal)
      return yield* new Forbidden({ message: "Directory unavailable" });
    found.push(answer);
  }
  return found;
});
const askOne = (principal: Principal, offset = 0) =>
  Effect.flatMap(ask([principal], offset), ([answer]) =>
    answer
      ? Effect.succeed(answer)
      : new Forbidden({ message: "Directory unavailable" }),
  );
/** Those of these people who are members now. */
const current = Effect.fn("visit.current")(function* (ids: string[]) {
  const { kind } = yield* People;
  const { organization } = yield* Visitor;
  // One text that is not an ID makes Agent Access refuse the whole question. A host app has wider IDs.
  const isId = kind === "access" ? /^\w+$/ : /^[\w.@|-]+$/;
  const principals = ids
    .filter((id) => isId.test(id))
    .map(memberIn(organization));
  const members: Member[] = [];
  for (let at = 0; at < principals.length; at += MOST_ASKED)
    for (const answer of yield* ask(principals.slice(at, at + MOST_ASKED)))
      members.push(...namesOf(answer.people));
  return members;
});
const open = Effect.fnUntraced(function* (members: Member[], asked?: string[]) {
  const visitor = yield* Visitor;
  const boards = yield* Boards;
  return yield* boards.in({ ...visitor, members, ...(asked && { asked }) });
});

/** For what needs no other people. */
export const enter = Effect.gen(function* () {
  const { actor } = yield* Visitor;
  return yield* open(yield* current([actor.id]));
});
/** The start of the directory, for a visitor who is in it. */
const start = Effect.gen(function* () {
  const { actor, organization } = yield* Visitor;
  const [all, self] = yield* ask([
    everybody(organization),
    memberIn(organization)(actor.id),
  ]);
  if (!all || !self)
    return yield* new Forbidden({ message: "Directory unavailable" });
  return { all, workspace: yield* open(namesOf(self.people)) };
});

/** Those who have or reported a task of a project, and are members now. */
export const involved = Effect.fn("visit.involved")(function* (
  project: string,
) {
  const { tasks } = yield* (yield* enter).get(project);
  const ids = tasks.flatMap(({ assignee, reporter }) =>
    assignee ? [assignee, reporter] : [reporter],
  );
  return yield* current([...new Set(ids)]);
});

export const commit = Effect.fn("visit.commit")(function* (change: Change) {
  const { actor } = yield* Visitor;
  const draft = yield* open([actor]);
  const asked = new Set<string>();
  const members: Member[] = [];
  const askMore = Effect.gen(function* () {
    const concerned = new Set([actor.id, ...(yield* draft.concerns(change))]);
    const ids = [...concerned].filter((id) => !asked.has(id));
    for (const id of ids) asked.add(id);
    members.push(...(yield* current(ids)));
    return ids.length > 0;
  });
  yield* askMore;
  for (;;) {
    const done = yield* Effect.result(
      Effect.flatMap(open(members, [...asked]), (own) => own.commit(change)),
    );
    // A task can get another assignee while we ask. Then the change was refused, and we ask about them too.
    if (Result.isSuccess(done) || !(yield* askMore))
      return yield* Effect.fromResult(done);
  }
});

/** With the first people of the directory. */
export const overview = Effect.gen(function* () {
  const { all, workspace } = yield* start;
  return {
    workspace,
    members: namesOf(all.people).slice(0, FIRST),
    partial: all.more || all.people.length > FIRST,
  };
});

/** People by name. It reads no further than the page that was asked for. */
export const find = Effect.fn("visit.find")(function* (
  text: string,
  after: number,
  count: number,
) {
  const { organization } = yield* Visitor;
  const needle = text.toLowerCase();
  const matches: Member[] = [];
  const seen = new Set<string>();
  let partial = false;
  let { all } = yield* start;
  for (let offset = 0; ;) {
    const fresh = namesOf(all.people).filter(({ id }) => !seen.has(id));
    for (const { id } of fresh) seen.add(id);
    matches.push(...fresh.filter((m) => m.name.toLowerCase().includes(needle)));
    if (!all.more || matches.length > after + count) break;
    offset += all.people.length;
    // Older servers ignore the offset and give the first page again.
    partial = !fresh.length || offset >= MOST_READ;
    if (partial) break;
    all = yield* askOne(everybody(organization), offset);
  }
  return {
    members: matches.slice(after, after + count),
    partial,
    ...(matches.length > after + count ? { next: after + count } : {}),
  };
});
