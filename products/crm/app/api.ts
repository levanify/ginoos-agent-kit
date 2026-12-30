import {
  type Changes,
  changes,
  CrmClient,
  CrmError,
  type Input,
  type Kind,
  type Me,
  type Row,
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
    // Somebody who left the organization of this tab goes on in the next one.
    if (
      error instanceof CrmError &&
      error.code === "forbidden" &&
      api.organization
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
/**
 * The keys of one form that is open. The same content always has the same key, so a save that is repeated
 * because its answer was lost is not done twice.
 */
export function keysOfForm() {
  const keys = new Map<string, string>();
  return (data: unknown) => {
    const content = JSON.stringify(data);
    const key = keys.get(content) ?? crypto.randomUUID();
    keys.set(content, key);
    return key;
  };
}

/** Changes the record, or creates one when there is none yet. */
export async function store<K extends Kind>(
  kind: K,
  record: Row<K> | undefined,
  data: unknown,
  key: string,
) {
  return record
    ? api.update(
        kind,
        record.id,
        record.version,
        changing[kind].parse(data),
        key,
      )
    : api.create(kind, creating[kind].parse(data), key);
}
