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

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
async function answer(url: string, body?: object, headers: Record<string, string> = {}) {
  const file = body instanceof File;
  const response = await fetch("/api" + url, {
    method: body ? "POST" : "GET",
    headers: { ...(body && { "Content-Type": file ? body.type : "application/json" }), ...headers },
    body: file ? body : body ? JSON.stringify(body) : null,
  });
  if (response.status === 401) throw new RequestError(401, "Sign in again.");
  const data = await response.json();
  if (!response.ok) throw new RequestError(response.status, data.error?.message || "Request failed");
  return data;
}
export const me = (): Promise<Me> => answer("/me");
export const projects = (): Promise<{ videos: Summary[] }> => answer("/videos");
export const createVideo = (body: object, organization: string): Promise<Video> =>
  answer("/videos", body, organization ? { "X-Organization": organization } : {});
/** Reads one part of a project. */
export const read = <Part extends keyof Answers>(video: string, part: Part): Promise<Answers[Part]> =>
  answer("/videos/" + video + part);
/** Saves a new revision of the cut and gives it. */
export const edit = (video: string, part: Route, body: object): Promise<Video> =>
  answer("/videos/" + video + part, body);
/** Asks for something beside the cut. The new state comes from reading it again. */
export const change = (
  video: string,
  part: "/comments" | "/resolve" | "/jobs",
  body: object,
): Promise<unknown> => answer("/videos/" + video + part, body);
export const upload = (video: string, file: File, type: string, operationKey: string): Promise<Media> =>
  answer(`/videos/${video}/media?${new URLSearchParams({ name: file.name, operationKey })}`, file, {
    "Content-Type": type,
  });
