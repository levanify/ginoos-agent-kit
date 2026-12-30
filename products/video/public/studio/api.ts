import type { Role } from "@agent-access/client";
import type { z } from "zod";
import type { comment, Media, savedVersion, summary, Video } from "../../src/engine.ts";

export type Comment = z.output<typeof comment>;
export type Opened = { project: Video; media: Media[]; comments: Comment[]; role: Role };
/** What the server answers. It is the same version as this page. */
type Answers = {
  "/me": { name: string; mode: "access" | "me" | "host"; organizations: { id: string; name: string }[] };
  "/videos": { videos: z.output<typeof summary>[] };
  "/open": Opened;
  "/comments": { comments: Comment[] };
  "/history": { versions: z.output<typeof savedVersion>[] };
  "/status": { revision: number; status: "unrendered" | "rendering" | "ready" | "failed" };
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
  if (response.status === 401) {
    location.reload();
    throw Error("Sign in again.");
  }
  const data = await response.json();
  if (!response.ok) throw new RequestError(response.status, data.error?.message || "Request failed");
  return data;
}
export const me = (): Promise<Answers["/me"]> => answer("/me");
export const projects = (): Promise<Answers["/videos"]> => answer("/videos");
export const createVideo = (body: object, organization: string): Promise<Video> =>
  answer("/videos", body, organization ? { "X-Organization": organization } : {});
/** Reads one part of a project. */
export const read = <Part extends "/open" | "/comments" | "/history" | "/status" | "/subtitles">(
  video: string,
  part: Part,
): Promise<Answers[Part]> => answer("/videos/" + video + part);
/** Asks for one change of a project. The new state comes from reading it again. */
export const change = (
  video: string,
  part: "/edits" | "/cuts" | "/subtitles" | "/restore" | "/comments" | "/resolve" | "/jobs",
  body: object,
): Promise<unknown> => answer("/videos/" + video + part, body);
export const upload = (video: string, file: File, type: string): Promise<Media> =>
  answer("/videos/" + video + "/media?name=" + encodeURIComponent(file.name), file, { "Content-Type": type });
