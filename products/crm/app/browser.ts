/** Where this tab keeps who it is for, and the ways that lead out of the page. */
const TOKEN = "crm";
const ORGANIZATION = "crm-organization";

/** The link that a CRM without Agent Access prints when it starts has the token behind the #. */
const given = new URLSearchParams(location.hash.slice(1)).get("token");
if (given) {
  sessionStorage.setItem(TOKEN, given);
  history.replaceState({}, "", location.pathname);
}
/** With Agent Access there is no token, and the browser's session says who this is. */
export const token = sessionStorage.getItem(TOKEN) ?? "";
export const organization = sessionStorage.getItem(ORGANIZATION) ?? undefined;

export function signIn(token: string) {
  sessionStorage.setItem(TOKEN, token);
  location.reload();
}
/** The server sends a page without a session to the sign-in. */
export const signInAgain = () => location.reload();
export async function signOut() {
  sessionStorage.removeItem(TOKEN);
  sessionStorage.removeItem(ORGANIZATION);
  const signal = AbortSignal.timeout(60_000);
  const how: RequestInit = { method: "POST", redirect: "manual", signal };
  // Whatever comes of it, the next page shows whether somebody is still signed in.
  if (!token) await fetch("/access/signout", how).catch(() => {});
  location.assign("/");
}
export const forgetOrganization = () => sessionStorage.removeItem(ORGANIZATION);
export function switchTo(organization: string) {
  sessionStorage.setItem(ORGANIZATION, organization);
  location.reload();
}
/** Gives somebody a file. */
export function download(name: string, value: unknown) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
