import type { Role } from "@agent-access/client";
import type { z } from "zod";
import type { comment, Media, savedVersion, summary, Video } from "../../src/engine.ts";
import { unsaved } from "./drafts.ts";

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
    if (unsaved()) throw Error("Sign in again in another tab. What you typed is still here.");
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
export type Edit = "/edits" | "/cuts" | "/subtitles" | "/restore";
/** Saves a new revision of the cut and gives it. */
export const edit = (video: string, part: Edit, body: object): Promise<Video> =>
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
