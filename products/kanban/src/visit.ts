import type {
  AgentIdentity,
  Done,
  Identity,
  Members,
  People,
  Principal,
} from "@agent-access/client";
import {
  type Change,
  type Kanban,
  KanbanError,
  requireThat as check,
  type Session,
} from "./index.js";

type Member = Session["members"][number];
/** Who asks, and what they may do. Who else is in the organization is asked for when it is needed. */
type Visitor = Omit<Session, "members" | "asked" | "directoryPartial">;

function visitorFrom(
  who: Identity | AgentIdentity,
  org: string,
  trace: string | null,
): Visitor {
  const membership = who.organizations.find((o) => o.id === org);
  check(
    membership && who.principals.includes(`organization:${org}`),
    "Select an organization you belong to",
    "forbidden",
  );
  const agent = "agent" in who ? who : null;
  check(
    !agent || (agent.organization === org && agent.scopes.includes("read")),
    "Agent cannot access this organization",
    "forbidden",
  );
  const { id, name } = who.person;
  return {
    organization: org,
    delegated: !!agent?.kit,
    ...(agent?.kit && trace ? { trace } : {}),
    actor: { id, name, ...(agent ? { agent: agent.agent } : {}) },
    admin: membership.role === "admin",
    write: !agent || agent.scopes.includes("write"),
  };
}

/** Agent Access takes at most this many principals in one question. */
const MOST_ASKED = 200;
/** Nobody reads further than this in a directory. */
const MOST_READ = 100_000;
const FIRST = 1000;

/**
 * One request to the board. Every way in asks the directory whether the visitor is a member at this
 * moment, because an identity can be remembered from before they left. `Kanban.for` refuses them then.
 * Nothing here is kept for the next request.
 */
export function visit(
  db: Kanban,
  people: People,
  who: Identity | AgentIdentity,
  org: string,
  /** Joins what Kit and we say about one call. */
  trace: string | null,
) {
  const visitor = visitorFrom(who, org, trace);
  const { organization, actor } = visitor;
  const everybody: Principal = `organization:${organization}`;
  const member = (id: string): Principal => `member:${organization}:${id}`;
  // One text that is not an ID makes Agent Access refuse the whole question. A host app has wider IDs.
  const isId = people.kind === "access" ? /^\w+$/ : /^[\w.@|-]+$/;
  const open = (members: Member[], asked?: string[]) =>
    db.for({ ...visitor, members, ...(asked && { asked }) });

  async function ask(principals: Principal[], offset = 0) {
    const answers = await people.call("members", {
      principals,
      ...(offset ? { offset } : {}),
    });
    return principals.map((principal, i): Members => {
      const answer = answers[i];
      check(
        answer?.principal === principal,
        "Directory unavailable",
        "forbidden",
      );
      return answer;
    });
  }
  /** Those of these people who are members now. */
  async function current(ids: string[]): Promise<Member[]> {
    const principals = ids.filter((id) => isId.test(id)).map(member);
    const found: Members[] = [];
    for (let at = 0; at < principals.length; at += MOST_ASKED)
      found.push(...(await ask(principals.slice(at, at + MOST_ASKED))));
    return found.flatMap((answer) => namesOf(answer.people));
  }
  /** The start of the directory, for a visitor who is in it. */
  async function start() {
    const [all, self] = await ask([everybody, member(actor.id)]);
    check(all && self, "Directory unavailable", "forbidden");
    return { all, workspace: open(namesOf(self.people)) };
  }
  /** For what needs no other people. */
  const enter = async () => open(await current([actor.id]));
  async function page(offset: number) {
    const [all] = await ask([everybody], offset);
    check(all, "Directory unavailable", "forbidden");
    return all;
  }

  return {
    visitor,
    /** Tells Agent Access what an agent did. What a person does here is in the history of the project. */
    record(done: Done) {
      if ("agent" in who) people.record(who, { ...done, trace });
    },
    enter,
    /** Those who have or reported a task of a project, and are members now. */
    async involved(project: string) {
      const { tasks } = await (await enter()).get(project);
      const ids = tasks.flatMap(({ assignee, reporter }) =>
        assignee ? [assignee, reporter] : [reporter],
      );
      return current([...new Set(ids)]);
    },
    async commit(change: Change) {
      const draft = open([actor]);
      const asked = new Set<string>();
      const members: Member[] = [];
      async function askMore() {
        const concerned = new Set([
          actor.id,
          ...(await draft.concerns(change)),
        ]);
        const ids = [...concerned].filter((id) => !asked.has(id));
        for (const id of ids) asked.add(id);
        members.push(...(await current(ids)));
        return ids.length > 0;
      }
      await askMore();
      for (;;)
        try {
          return await open(members, [...asked]).commit(change);
        } catch (error) {
          // A task can get another assignee while we ask. Then the change was refused, and we ask about them too.
          if (!(error instanceof KanbanError && (await askMore()))) throw error;
        }
    },
    /** With the first people of the directory. */
    async overview() {
      const { all, workspace } = await start();
      return {
        workspace,
        members: namesOf(all.people).slice(0, FIRST),
        partial: all.more || all.people.length > FIRST,
      };
    },
    /** People by name. It reads no further than the page that was asked for. */
    async find(text: string, after: number, count: number) {
      const needle = text.toLowerCase();
      const matches: Member[] = [];
      const seen = new Set<string>();
      let partial = false;
      let { all } = await start();
      for (let offset = 0; ;) {
        const fresh: Member[] = namesOf(all.people).filter(
          ({ id }) => !seen.has(id),
        );
        for (const { id } of fresh) seen.add(id);
        matches.push(
          ...fresh.filter((m) => m.name.toLowerCase().includes(needle)),
        );
        if (!all.more || matches.length > after + count) break;
        offset += all.people.length;
        // Older servers ignore the offset and give the first page again.
        partial = !fresh.length || offset >= MOST_READ;
        if (partial) break;
        all = await page(offset);
      }
      return {
        members: matches.slice(after, after + count),
        partial,
        ...(matches.length > after + count ? { next: after + count } : {}),
      };
    },
  };
}
export type Visit = ReturnType<typeof visit>;

const namesOf = (people: Member[]): Member[] =>
  people.map(({ id, name }) => ({ id, name }));
