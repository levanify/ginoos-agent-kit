/** What a request asks Agent Access about the people of an organization, and that nobody stays who left. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@agent-access/client";
import { first, organizations } from "./crew.ts";

/** A team of `size` people, and every question about them. */
async function team(t: TestContext, size: number) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const world = await organizations(t);
  const { access, agent } = world;
  const id = access.organization("Team");
  const [alex, pat] = [access.person("Alex", id), access.person("Pat", id)];
  for (let n = 2; n < size; n++) access.person(`Person ${n}`, id);
  const questions: (string | number)[][] = [];
  const { call } = access;
  access.call = (operation, input) => {
    if (operation === "members") {
      const { principals, offset } = input as {
        principals: Principal[];
        offset?: number;
      };
      questions.push([...principals, ...(offset ? [offset] : [])]);
    }
    return call(operation, input);
  };
  /** The questions that some work asks. */
  const asked = async (work: () => Promise<unknown>) => {
    questions.length = 0;
    await work();
    return [...questions];
  };
  return { ...world, id, alex, pat, asked, api: agent(alex, id).api };
}
const due = "2026-05-01";

test("a request asks only about the people it concerns, however many there are", async (t) => {
  const { id, alex, pat, api, asked, agent } = await team(t, 2500);
  const everybody = `organization:${id}`;
  const list = [[everybody], [everybody, 1000], [everybody, 2000]];
  assert.deepEqual(await asked(() => api.workspace()), [
    [alex.in(id)],
    ...list,
  ]);
  const { members } = await api.workspace();
  assert.equal(members.length, 2500);
  const ownerId = members.find(({ name }) => name === "Pat")?.id ?? "";

  const self = [[alex.in(id)]];
  const task = await api.create("tasks", { name: "Call", due });
  for (const work of [
    () => api.workspace(),
    () => api.me(),
    () => api.list("tasks"),
    () => api.get("tasks", task.id),
    () => api.history("tasks", task.id),
    () => api.context("tasks", task.id),
    () => api.create("tasks", { name: "Mine", due, ownerId: task.ownerId }),
    () => agent(alex, id).call("crm_follow_ups", {}),
    () => agent(alex, id).call("crm_search", { kind: "tasks" }),
    () => agent(alex, id).rpc("tools/list"),
  ])
    assert.deepEqual(await asked(work), self, String(work));
  // Wherever a member is named.
  const both = [...self, [pat.in(id)]];
  const followUp = { name: "Next", due, ownerId };
  const meeting = {
    name: "Meeting",
    channel: "Call",
    occurredAt: "2026-05-01T09:00:00Z",
  } as const;
  for (const work of [
    () => api.create("tasks", { name: "Theirs", due, ownerId }),
    () => api.update("tasks", task.id, 1, { ownerId }),
    () => api.create("interactions", { ...meeting, followUp }),
  ])
    assert.deepEqual(await asked(work), both, String(work));

  t.mock.timers.tick(61_000);
  assert.deepEqual(
    await asked(() => agent(alex, id).call("crm_settings", {})),
    [...self, ...list],
  );
});

test("many open pages read the list of everybody once, and a failure is not kept", async (t) => {
  const { id, alex, api, asked, access } = await team(t, 3);
  const pages = () =>
    Promise.all(Array.from({ length: 5 }, () => api.workspace()));
  const questions = (await asked(pages)).flat();
  assert.equal(questions.filter((one) => one === alex.in(id)).length, 5);
  assert.equal(
    questions.filter((one) => one === `organization:${id}`).length,
    1,
  );

  t.mock.timers.tick(61_000);
  const { call } = access;
  access.call = (operation, input) => {
    if (JSON.stringify(input).includes("organization:"))
      return Promise.resolve([]) as never;
    return call(operation, input);
  };
  await assert.rejects(api.workspace(), { code: "unavailable" });
  access.call = call;
  assert.equal((await api.workspace()).members.length, 3);
});

test("an answer that is older than somebody's leaving does not bring them back", async (t) => {
  const { id, pat, api, access, agent } = await team(t, 3);
  const { members } = await api.workspace();
  const ownerId = members.find(({ name }) => name === "Pat")?.id ?? "";
  const theirs = agent(pat, id).api;
  const asked = Promise.withResolvers<void>();
  const late = Promise.withResolvers<void>();
  const { call } = access;
  access.call = async (operation, input) => {
    const answer = await call(operation, input);
    access.call = call;
    asked.resolve();
    await late.promise;
    return answer;
  };
  const waiting = theirs.list("tasks");
  await asked.promise;
  access.leave(pat.id, id);
  const given = api.create("tasks", { name: "Theirs", due, ownerId });
  await assert.rejects(given, { code: "invalid" });
  late.resolve();
  await assert.rejects(waiting, { code: "forbidden" });
});

test("whoever left is out and gets nothing new, even while Agent Access still remembers them", async (t) => {
  const { id, pat, api, access, agent, browser } = await team(t, 3);
  const theirs = agent(pat, id);
  const { me } = await theirs.api.workspace();
  await theirs.api.create("companies", { name: "Lumen" });
  // The client keeps an identity for a minute, so it still says that they belong.
  const [who, asAgent] = [access.who, access.agent];
  const page = new Request("http://localhost", {
    headers: { cookie: pat.cookie },
  });
  const token = { authorization: `Bearer ${theirs.token}` };
  const remembered = [
    await who(page),
    await asAgent(new Request("http://localhost", { headers: token })),
  ] as const;
  access.leave(pat.id, id);
  access.who = async (request) =>
    request.headers.get("cookie") === pat.cookie ? remembered[0] : who(request);
  access.agent = async (request) =>
    request.headers.get("authorization") === token.authorization
      ? remembered[1]
      : asAgent(request);

  // The list of everybody was read a moment ago and still has them. The change asks again.
  const task = { name: "Call", due, ownerId: me.id };
  await assert.rejects(api.create("tasks", task), {
    code: "invalid",
    message: "Unknown member",
  });
  await assert.rejects(theirs.api.workspace(), { status: 403 });
  await assert.rejects(theirs.api.get("companies", me.id), { status: 403 });
  assert.equal((await theirs.send("tools/list")).status, 403);
  assert.equal((await browser(pat, id)("/v1/me")).status, 403);

  const after = await api.workspace();
  const former = after.members.find((member) => member.id === me.id);
  assert.deepEqual(former, { ...me, former: true });
  assert.equal(first(after.companies).ownerId, me.id);
});

test("a list that ends early makes nobody a former member", async (t) => {
  const { id, alex, api, access } = await team(t, 4);
  await api.workspace();
  t.mock.timers.tick(61_000);
  const { call } = access;
  // As an older Agent Access, which gives the first people whatever is asked.
  access.call = (async (
    operation: "members",
    input: { principals: Principal[] },
  ) => {
    const answers = await call(operation, input);
    if (input.principals[0] !== `organization:${id}`) return answers;
    return answers.map((one) => ({
      ...one,
      people: one.people.filter((person) => person.id === alex.id),
      more: true,
    }));
  }) as typeof call;
  const { members } = await api.workspace();
  assert.deepEqual(
    members.map(({ former }) => former),
    [undefined, undefined, undefined, undefined],
  );
});

test("somebody who joins while the list of everybody is read stays a member", async (t) => {
  const { id, api, access, agent } = await team(t, 3);
  await api.workspace();
  t.mock.timers.tick(61_000);
  const { call } = access;
  let robin: ReturnType<typeof agent> | undefined;
  // The answer is from the moment before Robin came, and arrives after their first request.
  access.call = (async (operation: "members", input: { principals: [] }) => {
    const answers = await call(operation, input);
    if (JSON.stringify(input).includes("organization:") && !robin) {
      robin = agent(access.person("Robin", id), id);
      await robin.api.me();
    }
    return answers;
  }) as typeof call;
  const { members } = await api.workspace();
  assert.deepEqual(members.map(({ name, former }) => [name, former]).at(-1), [
    "Robin",
    undefined,
  ]);
});
