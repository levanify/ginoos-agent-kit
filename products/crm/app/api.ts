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

/** What sends the data. It is the same request however often it is sent, so the server does it once. */
function request<K extends Kind>(
  kind: K,
  record: Saved | undefined,
  data: Data,
): () => Promise<Saved> {
  const key = crypto.randomUUID();
  if (!record) {
    const input = creating[kind].parse(data);
    return () => api.create(kind, input, key);
  }
  if ("followUp" in data || "team" in data)
    throw Error(
      "This was saved already. Its follow-up and its team cannot be changed here.",
    );
  const changes = changing[kind].parse(data);
  return () => api.update(kind, record.id, record.version, changes, key);
}
const changed = (before: Data, now: Data): Data =>
  Object.fromEntries(
    Object.keys({ ...before, ...now })
      .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(now[key]))
      .map((key) => [key, now[key]]),
  );

/**
 * Saves what one form says, each time somebody clicks. Without an answer nobody knows whether it was saved. So
 * the same request is sent again first, and what was typed since is an edit of the record that it gives.
 */
export function saverOfForm() {
  let saved: { record: Saved; data: Data } | undefined;
  let unanswered: { data: Data; send: () => Promise<Saved> } | undefined;
  async function ask(asked: NonNullable<typeof unanswered>) {
    const again = asked === unanswered;
    unanswered = asked;
    try {
      saved = { record: await asked.send(), data: asked.data };
      unanswered = undefined;
    } catch (error) {
      // Who is not let in now does not learn whether it was saved the first time.
      if (
        error instanceof CrmError &&
        error.status < 500 &&
        !(again && [401, 403].includes(error.status))
      )
        unanswered = undefined;
      throw error;
    }
  }
  return async (kind: Kind, record: Saved | undefined, data: Data) => {
    if (unanswered) await ask(unanswered);
    const rest = saved ? changed(saved.data, data) : data;
    if (saved && !Object.keys(rest).length) return;
    await ask({ data, send: request(kind, saved?.record ?? record, rest) });
  };
}
