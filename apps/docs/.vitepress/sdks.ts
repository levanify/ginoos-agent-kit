/** Everything that the site writes about. Its version is in versions.json, and nowhere else. */
import versions from "../versions.json" with { type: "json" };
import { REPOSITORY, SOURCE } from "./site.ts";

export type Id = keyof typeof versions;
/** What versions.json has of each. Without a repository, the release is in the old one of its own. */
export interface Version {
  version: string;
  repository?: string;
}
export const IDS = Object.keys(versions) as Id[];
/** All of them have a page of what they offer. The demo is an app. */
export const SDKS = IDS.filter((id) => id !== "demo");
export const versionOf = (id: Id): string => versions[id].version;

const NAMES: Record<Id, string> = {
  kit: "Agent Kit",
  access: "Access",
  harness: "Harness",
  brain: "Brain",
  memory: "Memory",
  tables: "Tables",
  office: "Office",
  whiteboard: "Whiteboard",
  sites: "Sites",
  kanban: "Kanban",
  crm: "CRM",
  video: "Video",
  "doc-parser": "Doc Parser",
  mail: "Mail",
  demo: "Demo",
};
export const nameOf = (id: Id): string => NAMES[id];

/** Where its code is in this repository. Kit is at the top. */
export const folderOf = (id: Id): string =>
  id === "kit" ? "" : id === "demo" ? "apps/demo/" : `products/${id}/`;
/** The address of one of its files, as it is now. */
export const sourceOf = (id: Id, file: string): string =>
  `${SOURCE}/blob/main/${folderOf(id)}${file}`;
/** Where each had its releases before it moved in. */
export const oldRepositoryOf = (id: Id): string =>
  id === "kit" ? "agent-kit" : id === "demo" ? "agent-kit-demo-app" : `agent-${id}-sdk`;
/** In this repository every tag begins with the name of what it releases. */
export const tagged = (id: Id): string => `${id === "kit" ? "agent-kit" : id}-v`;

/** The release that versions.json names: where it is, and where its files were at that time. */
export function releaseOf(id: Id) {
  const { version, repository }: Version = versions[id];
  const isHere = repository === REPOSITORY;
  const tag = isHere ? `${tagged(id)}${version}` : `v${version}`;
  const from = `levanify/${isHere ? REPOSITORY : oldRepositoryOf(id)}`;
  return {
    /** What `git clone --branch` takes. */
    tag,
    repository: `https://github.com/${from}`,
    page: `https://github.com/${from}/releases/tag/${tag}`,
    /** What it attaches is below this. */
    files: `https://github.com/${from}/releases/download/${tag}`,
    raw: (file: string) =>
      `https://raw.githubusercontent.com/${from}/${tag}/${isHere ? folderOf(id) : ""}${file}`,
  };
}

/** Kit puts this in front of the names of their tools. */
export const isInKit = (id: Id): boolean =>
  !["kit", "access", "harness", "doc-parser", "mail", "demo"].includes(id);

/**
 * `%tables%` in a page is the version of Tables, also in a code block. `%tables-release%` is the address of that
 * release, `%tables-files%` the one of what it attaches, and `%tables-tag%` its tag.
 */
export function fillVersions(text: string): string {
  return text.replace(/%([a-z-]+?)(-release|-files|-tag)?%/g, (_, id: string, what?: string) => {
    if (!Object.hasOwn(versions, id))
      throw new Error(`There is no version of "${id}". versions.json has ${IDS.join(", ")}.`);
    const { page, files, tag } = releaseOf(id as Id);
    return what === "-release"
      ? page
      : what === "-files"
        ? files
        : what === "-tag"
          ? tag
          : versionOf(id as Id);
  });
}
