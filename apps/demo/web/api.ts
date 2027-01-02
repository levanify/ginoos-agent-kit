/** What the server said no with. An error page of something in between has none. */
const problemIn = (said: unknown): unknown => {
  const error = typeof said === "object" && said && "error" in said ? said.error : undefined;
  return typeof error === "object" && error && "message" in error ? error.message : undefined;
};
/** Asks the server of this page. */
export async function api<T>(
  path: string,
  method: "GET" | "POST" = "GET",
  body?: FormData,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    ...(body && { body }),
  });
  if (response.status === 401) {
    // The page itself sends people to sign in.
    location.reload();
    return new Promise(() => {});
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own server answers as server/api.ts says
  if (response.ok) return (await response.json()) as T;
  const problem = problemIn(await response.json().catch(() => null));
  throw new Error(
    typeof problem === "string" ? problem : `The server answered ${response.status}.`,
  );
}
