import {
  type Changes,
  changes,
  CrmClient,
  CrmError,
  type Input,
  type Kind,
  type Me,
  schemas,
  type Workspace,
} from "../src/client.ts";

const TOKEN = "crm";
const ORGANIZATION = "crm-organization";

/** The link that a CRM without Agent Access prints when it starts has the token behind the #. */
const given = new URLSearchParams(location.hash.slice(1)).get("token");
if (given) {
  sessionStorage.setItem(TOKEN, given);
  history.replaceState({}, "", location.pathname);
}
const token = sessionStorage.getItem(TOKEN) ?? "";
/** With Agent Access there is no token, and the browser's session says who this is. */
export const api = new CrmClient("", token);
api.organization = sessionStorage.getItem(ORGANIZATION) ?? undefined;

export function signIn(token: string) {
  sessionStorage.setItem(TOKEN, token);
  location.reload();
}
/** The server sends a page without a session to the sign-in. */
export const signInAgain = () => location.reload();
export async function signOut() {
  sessionStorage.removeItem(TOKEN);
  sessionStorage.removeItem(ORGANIZATION);
  if (!token)
    await fetch("/access/signout", { method: "POST", redirect: "manual" });
  location.assign("/");
}
export function switchTo(organization: string) {
  sessionStorage.setItem(ORGANIZATION, organization);
  location.reload();
}

export async function load(): Promise<{ me: Me; workspace: Workspace }> {
  try {
    const [me, workspace] = await Promise.all([api.me(), api.workspace()]);
    return { me, workspace };
  } catch (error) {
    // Somebody who left the organization of this tab goes on in the next one, on a page that is opened again.
    if (
      error instanceof CrmError &&
      error.code === "forbidden" &&
      api.organization &&
      !api.member
    ) {
      sessionStorage.removeItem(ORGANIZATION);
      api.organization = undefined;
      return load();
    }
    throw error;
  }
}

const creating: { [K in Kind]: { parse(data: unknown): Input<K> } } = schemas;
const changing: { [K in Kind]: { parse(data: unknown): Changes<K> } } = changes;
type Data = Record<string, unknown>;
/** The record as it was after a save. */
type Saved = { id: string; version: number };

/** What sends the data. However often it is sent, the server does it once, because the key stays the same. */
function request<K extends Kind>(
  kind: K,
  record: Saved | undefined,
  data: Data,
  key: string,
): () => Promise<Saved> {
  if (!record) {
    const input = creating[kind].parse(data);
    return () => api.create(kind, input, key);
  }
  const changes = changing[kind].parse(data);
  return () => api.update(kind, record.id, record.version, changes, key);
}

/** What a record keeps from its creation, as people call it. */
const FIXED: Record<string, string> = {
  private: "privacy",
  team: "team",
  dealIds: "deals",
  pipeline: "pipeline",
  followUp: "follow-up",
};
/** What an edit has to change in a record that was saved from `before`. */
function changed(before: Data, now: Data): Data {
  const keys = Object.keys({ ...before, ...now }).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(now[key]),
  );
  const restricts =
    (keys.includes("private") && now.private) ||
    (keys.includes("team") && !before.team);
  if (restricts)
    throw Error(
      "This was saved already, and others can see it. That cannot be changed any more.",
    );
  // A field that is gone would be left out of the edit, and its old value would stay.
  const fixed = keys.find((key) => key in FIXED || now[key] === undefined);
  if (fixed)
    throw Error(
      `This was saved already. Its ${FIXED[fixed] ?? fixed} cannot be changed here.`,
    );
  return Object.fromEntries(keys.map((key) => [key, now[key]]));
}

/**
 * Saves what one form says, each time somebody clicks. Without an answer nobody knows whether it was saved. So
 * the next request has the same key. The server does it when the first one never came. Otherwise it says that
 * the key is used, the first one is asked again, and what was typed since is an edit of the record it gives.
 */
export function saverOfForm() {
  let saved: { record: Saved; data: Data } | undefined;
  /** The server did one of these at most, because they share the key. Latest first. */
  let unanswered:
    | { key: string; sent: { data: Data; send: () => Promise<Saved> }[] }
    | undefined;
  return async function save(
    kind: Kind,
    record: Saved | undefined,
    data: Data,
  ): Promise<void> {
    const rest = saved ? changed(saved.data, data) : data;
    if (saved && !unanswered && !Object.keys(rest).length) return;
    const key = unanswered?.key ?? crypto.randomUUID();
    const send = request(kind, saved?.record ?? record, rest, key);
    const sent = [{ data, send }, ...(unanswered?.sent ?? [])];
    unanswered = { key, sent };
    for (const each of sent)
      try {
        saved = { record: await each.send(), data: each.data };
        unanswered = undefined;
        break;
      } catch (error) {
        if (!(error instanceof CrmError)) throw error;
        if (error.code === "key_reused" && each !== sent.at(-1)) continue;
        // Who is not let in does not learn whether something was saved before.
        if (error.status < 500 && ![401, 403].includes(error.status))
          unanswered = undefined;
        throw error;
      }
    if (saved?.data !== data) await save(kind, record, data);
  };
}
