/** Brings the members of one organization up to date with who is in it now. */
import { People, type Principal } from "@agent-access/client/effect";
import { Cache, Clock, Context, Duration, Effect, Exit, Layer } from "effect";
import { AccessAway, Forbidden } from "./errors.ts";
import { membersIn } from "./members.ts";
import type { MemberId, OrganizationId } from "./session.ts";
import { Stored } from "./stored.ts";

/** Agent Access takes at most this many principals in one question. */
const MOST_ASKED = 200;
/**
 * For this long nobody reads everybody again, so many open pages cost no more than one. A colleague who joins
 * can take a minute to appear. Whoever leaves is out at once, because every request asks about its own person,
 * and gets nothing new, because every change asks about the members it names.
 */
const FRESH = 60_000;
/** Of which `everybody` remembers that it was read. */
const MOST_ORGANIZATIONS = 10_000;

export const OUTSIDE =
  "Choose an organization in Agent Access that you belong to.";
/** Agent Access said no, or nothing. */
export const away = () =>
  new AccessAway({ message: "Agent Access does not answer. Try again soon." });

type Asked = typeof Principal.Type;
type Known = ReadonlyMap<string, string>;
/** The people of an organization who are there now, with their names. */
type Present = Map<string, string>;

export class Directory extends Context.Service<
  Directory,
  {
    /** Before a change that names members: whether each of them is still there. */
    readonly check: (
      organization: OrganizationId,
      members: readonly string[],
    ) => Effect.Effect<void, AccessAway>;
    /** Before a list of everybody. Many calls to Agent Access in a large organization. */
    readonly readAll: (
      organization: OrganizationId,
    ) => Effect.Effect<void, AccessAway>;
    /**
     * The member that a person is now. It asks every time, because Agent Access can remember an identity from
     * a minute before the person left.
     */
    readonly memberOf: (
      organization: OrganizationId,
      person: string,
    ) => Effect.Effect<MemberId, AccessAway | Forbidden>;
  }
>()("crm/Directory") {
  /** Without Agent Access nobody else decides who a member is, and members come in by their token. */
  static readonly local = Layer.succeed(Directory, {
    check: () => Effect.void,
    readAll: () => Effect.void,
    memberOf: () => Effect.fail(new Forbidden({ message: OUTSIDE })),
  });

  static readonly layer = Layer.effect(
    Directory,
    Effect.gen(function* () {
      const people = yield* People;
      const stored = yield* Stored;

      const ask = Effect.fn("Directory.ask")(
        function* (principals: readonly Asked[], offset = 0) {
          const answers = yield* people.call("members", {
            principals: [...principals],
            ...(offset && { offset }),
          });
          return yield* Effect.forEach(
            principals,
            (principal, i) => {
              const answer = answers[i];
              return answer?.principal === principal
                ? Effect.succeed(answer)
                : Effect.fail(
                    new AccessAway({
                      message: "Agent Access gave no members.",
                    }),
                  );
            },
            { concurrency: 1 },
          );
        },
        Effect.catchTags({
          AccessRefused: () => Effect.fail(away()),
          AccessUnreachable: () => Effect.fail(away()),
        }),
      );
      const names = (organization: OrganizationId, persons?: string[]) =>
        stored.of(organization).read((rows) => membersIn(rows).names(persons));

      /** Stores what changed. Almost always nothing did, and then no request waits for others that write. */
      const store = Effect.fn("Directory.store")(function* (
        organization: OrganizationId,
        known: Known,
        present: Present,
        left: readonly string[],
      ) {
        const arrived = [...present]
          .filter(([id, name]) => known.get(id) !== name)
          .map(([id, name]) => ({ id, name }));
        if (!arrived.length && !left.length) return;
        yield* stored.of(organization).write((rows) => {
          const members = membersIn(rows);
          return Effect.andThen(members.arrived(arrived), members.left(left));
        });
      });

      const follow = Effect.fn("Directory.follow")(function* (
        organization: OrganizationId,
        persons: string[],
      ) {
        // Before the question, so that an older answer does not bring back somebody who left since.
        const known = yield* names(organization, persons);
        const present: Present = new Map();
        for (let at = 0; at < persons.length; at += MOST_ASKED) {
          const asked = persons.slice(at, at + MOST_ASKED);
          const answers = yield* ask(
            asked.map((id): Asked => `member:${organization}:${id}`),
          );
          for (const person of answers.flatMap((answer) => answer.people))
            present.set(person.id, person.name);
        }
        const left = [...known.keys()].filter((id) => !present.has(id));
        yield* store(organization, known, present, left);
      });

      const followAll = Effect.fn("Directory.followAll")(function* (
        organization: OrganizationId,
      ) {
        // Before the question, so that nobody who comes while it is answered seems to have left.
        const known = yield* names(organization);
        const present: Present = new Map();
        for (;;) {
          const before = present.size;
          const [page] = yield* ask([`organization:${organization}`], before);
          for (const person of page?.people ?? [])
            present.set(person.id, person.name);
          const isComplete = !page?.more;
          if (!isComplete && present.size > before) continue;
          // Somebody who is missing from a part of the list may well be there.
          const left = isComplete
            ? [...known.keys()].filter((id) => !present.has(id))
            : [];
          return yield* store(organization, known, present, left);
        }
      });
      /**
       * That everybody of an organization was read a moment ago. What is read is the same whoever asks: CRM itself asks
       * Agent Access, and nothing of the person or agent goes along. So the organization is all that decides, and no
       * answer comes out of here: rights are looked up in the database, for each request.
       */
      const everybody = yield* Cache.makeWith(
        Effect.fnUntraced(function* (organization: OrganizationId) {
          const started = yield* Clock.currentTimeMillis;
          yield* followAll(organization);
          // It counts from the question, because the answer is as old as that.
          return FRESH - ((yield* Clock.currentTimeMillis) - started);
        }),
        {
          capacity: MOST_ORGANIZATIONS,
          // A failure is not kept, so the next one asks again.
          timeToLive: (read) =>
            Exit.isSuccess(read)
              ? Duration.millis(Math.max(0, read.value))
              : Duration.zero,
        },
      );

      return Directory.of({
        check: Effect.fn("Directory.check")(function* (organization, members) {
          if (!members.length) return;
          const persons = yield* stored
            .of(organization)
            .read((rows) => membersIn(rows).persons(members));
          if (persons.length) yield* follow(organization, persons);
        }),
        readAll: (organization) =>
          Effect.asVoid(Cache.get(everybody, organization)),
        memberOf: Effect.fn("Directory.memberOf")(
          function* (organization, person) {
            yield* follow(organization, [person]);
            const id = yield* stored
              .of(organization)
              .read((rows) => membersIn(rows).ofPerson(person));
            return id ?? (yield* new Forbidden({ message: OUTSIDE }));
          },
        ),
      });
    }),
  );
}
