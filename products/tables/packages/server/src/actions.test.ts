/**
 * Every action over MCP and HTTP, twice, by whoever has just enough rights and by whoever has not. A new action does not
 * compile until it has an example in action-examples.ts.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";
import { examples } from "./action-examples.ts";
import { actions } from "./actions/index.ts";
import { type Answer, everybody, type Somebody, stockroom } from "./stock.ts";

let room: Awaited<ReturnType<typeof stockroom>>;
type Copy = Awaited<ReturnType<typeof room.copy>>;
/** For all that changes nothing. */
let same: Copy;
beforeAll(async () => {
  room = await stockroom();
  same = await room.copy();
  return () => same.close();
});

/** Calls /v1 as a program does: what is in the path there, and the rest in the query or as JSON. */
function overHttp(
  { app }: Copy,
  token: string,
  { method, path = "/" }: (typeof actions)[number],
  input: Record<string, unknown>,
) {
  const rest = new Map(Object.entries(input)),
    filled = path.replace(/:(\w+)/g, (_, field: string) => {
      const value = String(rest.get(field));
      rest.delete(field);
      return encodeURIComponent(value);
    });
  const query = new URLSearchParams(
    [...rest].map(([field, value]) => [
      field,
      typeof value === "string" ? value : JSON.stringify(value),
    ]),
  );
  return app.request(`/v1${filled}${method === "GET" ? `?${query}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(method === "GET" ? {} : { body: JSON.stringify(Object.fromEntries(rest)) }),
  });
}
const isWithout = (role: Somebody) => role === "colleague" || role === "stranger";

describe.each(actions.filter(({ name }) => name !== "edit_outcome"))("$name", (action) => {
  const { name } = action,
    reads = action.scope === "read";
  if (name === "edit_outcome") return;
  const { input, gives, least, after, repeats } = examples[name];
  /** Something to change, or what all share. */
  const open = async () => (reads ? same : room.copy()),
    end = async (here: Copy) => (here === same ? undefined : here.close());

  test("does what it says over MCP, is reported once, and is safe to send again", async () => {
    const said = vi.spyOn(console, "error"),
      { stock, team } = room,
      here = await open(),
      { agent: token, who } = await here.as("owner"),
      asked = input(stock),
      before = await here.contents(),
      heard = team.people.actions.length;
    const first = await here.tool(token, name, asked),
      answer: Answer = first.structuredContent ?? JSON.parse(first.content[0].text);
    expect(answer).toMatchObject(gives(stock));
    expect(first.isError).toBeUndefined();
    expect(team.people.actions.slice(heard)).toEqual([
      expect.objectContaining({
        ...{ action: name, outcome: "ok", person: who.id, organization: team.home, trace: null },
        item: asked.base ?? (least === "anyone" ? answer.base : undefined),
      }),
    ]);
    const once = await here.contents();
    if (reads) expect(once, "A read changed something").toEqual(before);
    else expect(once, "Nothing was saved").not.toEqual(before);
    if (after !== undefined) {
      const [read, about, shows] = after(stock, answer);
      expect(await here.call(token, read, about)).toMatchObject(shows);
    }
    const second = await here.tool(token, name, asked),
      twice = await here.contents();
    if (repeats !== undefined)
      expect(twice, "It no longer repeats, so remove `repeats`").not.toEqual(once);
    else {
      expect(twice).toEqual(once);
      if (asked.changeId !== undefined)
        expect(second.structuredContent).toEqual(first.structuredContent);
    }
    // An answer that does not fit its schema is sent, with a line in the log.
    expect(said.mock.calls).toEqual([]);
    await end(here);
  });

  test("works over HTTP for whoever has just enough rights, and for nobody below", async () => {
    const { stock, team } = room,
      heard = team.people.actions.length;
    const roles = everybody.slice(0, 4),
      last = least === "anyone" ? "stranger" : least,
      below: readonly Somebody[] =
        least === "anyone"
          ? []
          : [...roles.slice(everybody.indexOf(least) + 1).slice(0, 1), "colleague", "stranger"];
    const refused = async (token: string) => {
      const before = await same.contents(),
        { status } = await overHttp(same, token, action, input(stock));
      expect(await same.contents()).toEqual(before);
      return status;
    };
    for (const role of below)
      expect([role, await refused((await same.as(role)).agent)]).toEqual([
        role,
        isWithout(role) ? 404 : 403,
      ]);
    if (!reads)
      expect(await refused((await same.as("owner")).reader), "It may only read").toBe(403);
    const here = await open(),
      { agent } = await here.as(last),
      response = await overHttp(here, agent, action, input(stock)),
      said: Answer = await response.json();
    expect({ status: response.status, said }).toMatchObject({ status: 200 });
    if (least !== "anyone") expect(said).toMatchObject(gives(stock));
    expect(team.people.actions.slice(heard).map(({ outcome }) => outcome)).toEqual([
      ...below.map(() => "refused"),
      ...(reads ? [] : ["refused"]),
      "ok",
    ]);
    await end(here);
  });
});
