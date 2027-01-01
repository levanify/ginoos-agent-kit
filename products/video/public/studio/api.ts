/** What Studio asks the server, which is the same version as this page. */
import type { Media, Video } from "../../src/cut.ts";
import type { Comment, Me, Opened, Render, Route, Summary, Version } from "./state.ts";

type Answers = {
  "/open": Opened;
  "/comments": { comments: Comment[] };
  "/history": { versions: Version[] };
  "/status": { revision: number; status: Render };
  "/subtitles": { text: string };
};

const refused = (status: number, message: string) => Object.assign(new Error(message), { status });
/** The status of a refusal, or undefined if there was no answer. */
export const statusOf = (error: unknown) =>
  error instanceof Error && "status" in error && typeof error.status === "number"
    ? error.status
    : undefined;
/** What the server says in an answer. It is the same version as this page, so it has the same types. */
export async function bodyOf<Body>(response: Response) {
  const body: unknown = await response.json();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The one place that trusts our own server.
  return body as Body;
}
/** For reading, which is done again. What somebody made is never given up. */
const longestRead = 60_000;
async function answer<Answer>(
  url: string,
  body?: object,
  headers: Record<string, string> = {},
): Promise<Answer> {
  const file = body instanceof File;
  const signal = body ? null : AbortSignal.timeout(longestRead);
  const response = await fetch("/api" + url, {
    signal,
    method: body ? "POST" : "GET",
    headers: { ...(body && { "Content-Type": file ? body.type : "application/json" }), ...headers },
    body: file ? body : body ? JSON.stringify(body) : null,
  }).catch((error) => {
    throw signal?.aborted ? new Error("The server does not answer.") : error;
  });
  if (response.status === 401) throw refused(401, "Sign in again.");
  if (response.ok) return bodyOf<Answer>(response);
  const said = await bodyOf<{ error?: { message?: string } } | null>(response);
  throw refused(response.status, said?.error?.message || "Request failed");
}
export const me = (): Promise<Me> => answer("/me");
export const projects = (): Promise<{ videos: Summary[] }> => answer("/videos");
export const createVideo = (body: object, organization: string): Promise<Video> =>
  answer("/videos", body, organization ? { "X-Organization": organization } : {});
/** Reads one part of a project. */
export const read = <Part extends keyof Answers>(
  video: string,
  part: Part,
): Promise<Answers[Part]> => answer("/videos/" + video + part);
/** Saves a new revision of the cut and gives it. */
export const edit = (video: string, part: Route, body: object): Promise<Video> =>
  answer("/videos/" + video + part, body);
/** Asks for something beside the cut. The new state comes from reading it again. */
export const change = (
  video: string,
  part: "/comments" | "/resolve" | "/jobs",
  body: object,
): Promise<unknown> => answer("/videos/" + video + part, body);
export const upload = (
  video: string,
  file: File,
  type: string,
  operationKey: string,
): Promise<Media> =>
  answer(`/videos/${video}/media?${new URLSearchParams({ name: file.name, operationKey })}`, file, {
    "Content-Type": type,
  });
