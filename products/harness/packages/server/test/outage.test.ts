import { DatabaseUnavailable } from "@miso-agent-stack/database/effect";
import { expect, it, vi } from "vitest";
import { createApp, createVault } from "../src/index.ts";
import { cookieOf, db, key, ORIGIN, people, server } from "./support.ts";

/** What people hear when the database breaks off, or refuses something. */
const asked = async (method: "GET" | "PUT", error: Error) => {
  const fails = () => Promise.reject(error);
  const app = createApp({
    ...{ engine: server.engine, people, origin: ORIGIN, checkUrl: () => {} },
    vault: { ...createVault(db, "m".repeat(40)), putKey: fails, keys: fails },
  });
  const answer = await app.request("/v1/keys", {
    ...{ method, headers: { cookie: cookieOf("ann"), origin: ORIGIN } },
    ...(method === "PUT" && { body: JSON.stringify(key) }),
  });
  return { status: answer.status, ...(await answer.json()).error };
};

it.each([
  ["a change may have been saved", "PUT", true, "may have been saved"],
  ["to try again", "GET", false, "Try again"],
] as const)("says that %s when the connection is lost", async (_, method, maybeSaved, words) => {
  const error = new DatabaseUnavailable({ maybeSaved, reason: "ECONNRESET" });
  expect(await asked(method, error)).toEqual({
    ...{ status: 503, code: "unavailable", message: expect.stringContaining(words) },
  });
});

it("says nothing of what broke, and that a change may have been saved", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { message, ...rest } = await asked("PUT", new Error("no space left on disk 7"));
  expect(rest).toEqual({ status: 500, code: "internal" });
  expect(message).toContain("may have been saved");
  expect(message).not.toContain("disk");
  log.mockRestore();
  error.mockRestore();
});
