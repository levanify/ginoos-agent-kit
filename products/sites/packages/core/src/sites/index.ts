import type { Principal } from "@agent-access/client";
import { Effect, Layer, Result } from "effect";
import { attribute, requireScope, roleIn } from "../actors.ts";
import { type Actor, Sites, type SitesService } from "../contracts.ts";
import { first, guard, guarded, run, sql } from "../db/sql.ts";
import { refuse, type SiteError } from "../errors.ts";
import { idFrom, newId } from "../ids.ts";
import { Control } from "../ports.ts";
import { nowText } from "../time.ts";
import { SiteAccess, stillAllowed } from "./access.ts";
import { logged, makeActivity } from "./activity.ts";
import { makeShares } from "./shares.ts";
import { checkSlug, slugsFor } from "./slug.ts";
import { Trash } from "./trash.ts";
import { Versions } from "./versions.ts";

const slugTaken = (slug: string) =>
  Effect.fail(refuse("conflict", `The address "${slug}" is taken. Choose another one.`));

const slugIsFree = (slug: string) =>
  guard(sql`NOT EXISTS (SELECT 1 FROM sites WHERE slug = ${slug})`);

function checkName(name: string): Result.Result<string, SiteError> {
  const trimmed = name.trim();
  return !trimmed || trimmed.length > 100
    ? Result.fail(refuse("invalid", "A site needs a name of 1 to 100 characters."))
    : Result.succeed(trimmed);
}

interface Home {
  organization: string | null;
  owner: Principal;
}

/** Whose a new site is: of the organization it is made in, or of its maker alone. */
function homeFor(actor: Actor, chosen: string | null | undefined): Result.Result<Home, SiteError> {
  if (actor.kind !== "user" && actor.kind !== "agent")
    return Result.fail(refuse("unauthorized", "Sign in to make a site."));
  const { userId, identity } = actor;
  const ids = identity.organizations.map(({ id }) => id);
  if (actor.kind === "user" && chosen === undefined && ids.length > 1)
    return Result.fail(
      refuse(
        "invalid",
        `Say which organization the site belongs to: ${identity.organizations.map(({ name }) => name).join(", ")}.`,
      ),
    );
  const organization =
    actor.kind === "agent" ? actor.organization : chosen === undefined ? (ids[0] ?? null) : chosen;
  if (organization !== null && !ids.includes(organization))
    return Result.fail(
      refuse("not_found", "You are not in that organization. Choose one of yours."),
    );
  return Result.succeed({
    organization,
    owner: organization === null ? `person:${userId}` : `member:${organization}:${userId}`,
  });
}

const make = Effect.gen(function* () {
  const control = yield* Control;
  const access = yield* SiteAccess;
  const versions = yield* Versions;
  const trash = yield* Trash;
  const shares = yield* makeShares;
  const { record, report, ...activity } = yield* makeActivity;

  const insert = Effect.fnUntraced(function* (
    actor: Actor,
    home: Home,
    name: string,
    slug: string,
    /** If the same call was made before, it has made this site already. */
    given: string | null,
  ) {
    const id = given ?? newId("site");
    const at = yield* nowText;
    yield* guarded(
      control,
      [
        slugIsFree(slug),
        guard(sql`NOT EXISTS (SELECT 1 FROM sites WHERE id = ${id})`),
        sql`INSERT INTO sites (id, slug, name, organization, draft_version, created_at, updated_at)
          VALUES (${id}, ${slug}, ${name}, ${home.organization}, 0, ${at}, ${at})`,
        sql`INSERT INTO shares (site_id, principal, role, added_at)
          VALUES (${id}, ${home.owner}, 'owner', ${at})`,
        logged(id, at, attribute(actor, "owner"), "site.created", { name, slug }),
      ],
      () => Effect.flatMap(madeBefore(actor, id), (made) => (made ? Effect.void : slugTaken(slug))),
    );
    return yield* access.open(actor, id);
  });

  /**
   * What a call with the same `changeId` has made. If its first files were not saved, it is empty and perhaps in the
   * trash, and the caller goes on with it.
   */
  const madeBefore = Effect.fnUntraced(function* (actor: Actor, id: string) {
    const row = yield* first<{ draft_version: number; trashed_at: string | null }>(
      control,
      sql`SELECT draft_version, trashed_at FROM sites WHERE id = ${id}`,
    );
    if (!row) return null;
    if (row.trashed_at !== null) {
      if (row.draft_version > 0)
        return yield* refuse(
          "conflict",
          "This change_id has made its site already, and that is in the trash. Take another one for a new site.",
        );
      const at = yield* nowText;
      yield* run(control, [
        sql`UPDATE sites SET trashed_at = NULL, updated_at = ${at} WHERE id = ${id}`,
        logged(id, at, attribute(actor, "owner"), "site.restored", {}),
      ]);
    }
    return yield* access.open(actor, id);
  });

  const service: SitesService = {
    ...versions.service,
    ...shares,
    ...activity,
    ...trash.service,

    unchecked: {
      find: access.find,
      version: versions.version,
      readFile: versions.readFile,
      approvedHosts: versions.approvedHosts,
      opening: access.opening,
      isPublic: access.isPublic,
      record,
      report,
    },

    list: Effect.fn("Sites.list")(function* (actor) {
      yield* Effect.fromResult(requireScope(actor, "read"));
      const sites = yield* access.sitesOf(actor, sql`sites.trashed_at IS NULL`);
      sites.sort((a, b) => (a.updatedAt > b.updatedAt ? -1 : 1));
      return yield* Effect.forEach(
        sites.flatMap((site) => {
          const role = roleIn(site, actor);
          return role ? [{ site, role }] : [];
        }),
        ({ site, role }) => access.withRole(site, role),
        { concurrency: "unbounded" },
      );
    }),

    get: Effect.fn("Sites.get")(function* (actor, idOrSlug, minimum) {
      yield* Effect.fromResult(requireScope(actor, "read"));
      return yield* access.open(actor, idOrSlug, minimum);
    }),

    create: Effect.fn("Sites.create")(function* (actor, input) {
      yield* Effect.fromResult(requireScope(actor, "write"));
      const home = yield* Effect.fromResult(homeFor(actor, input.organization));
      const name = yield* Effect.fromResult(checkName(input.name));
      const { changeId } = input;
      const id =
        changeId === undefined ? null : yield* idFrom("site", [home.owner, name, changeId]);
      const before = id && (yield* madeBefore(actor, id));
      if (before) return before;
      if (input.slug !== undefined) {
        const slug = yield* Effect.fromResult(checkSlug(input.slug));
        return yield* insert(actor, home, name, slug, id);
      }
      for (const slug of slugsFor(name)) {
        const site = yield* insert(actor, home, name, slug, id).pipe(
          Effect.catchTag("Conflict", () => Effect.succeed(null)),
        );
        if (site) return site;
      }
      return yield* refuse("conflict", "Could not find a free address. Pass a slug of your own.");
    }),

    /** A new address breaks links and frees the old one for others, so it takes the owner. */
    rename: Effect.fn("Sites.rename")(function* (actor, siteId, input) {
      const moving = input.slug !== undefined;
      yield* Effect.fromResult(requireScope(actor, moving ? "publish" : "write"));
      const site = yield* access.open(actor, siteId, moving ? "owner" : "editor");
      const name =
        input.name === undefined ? site.name : yield* Effect.fromResult(checkName(input.name));
      const slug =
        input.slug === undefined ? site.slug : yield* Effect.fromResult(checkSlug(input.slug));
      // Only what is new is written: a colleague may be changing the other one right now.
      const changed = { ...(name !== site.name && { name }), ...(slug !== site.slug && { slug }) };
      if (!Object.keys(changed).length) return site;
      const at = yield* nowText;
      yield* guarded(
        control,
        [
          stillAllowed(site, actor, moving ? "owner" : "editor"),
          ...(changed.slug === undefined ? [] : [slugIsFree(slug)]),
          sql`UPDATE sites SET name = COALESCE(${changed.name ?? null}, name),
            slug = COALESCE(${changed.slug ?? null}, slug), updated_at = ${at} WHERE id = ${site.id}`,
          logged(site.id, at, attribute(actor, site.role), "site.renamed", changed),
        ],
        () =>
          Effect.andThen(access.open(actor, site.id, moving ? "owner" : "editor"), slugTaken(slug)),
      );
      return yield* access.open(actor, site.id);
    }),
  };
  return service;
});

export const sitesLayer = Layer.effect(Sites, make);
