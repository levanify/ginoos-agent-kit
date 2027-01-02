import { createHash, randomBytes } from "node:crypto";

export const newId = (prefix: string): string => prefix + randomBytes(12).toString("hex");
/**
 * The ID of something new that somebody has their own ID for, always the same. Who asks again after a lost answer finds
 * what is there by it.
 */
export const madeId = (prefix: string, person: string, changeId: string | undefined): string =>
  changeId === undefined
    ? newId(prefix)
    : prefix + printOf(JSON.stringify([person, changeId])).slice(0, 24);
export const newToken = (): string => randomBytes(32).toString("base64url");
/** Only this is stored, so a copy of the database lets nobody in. */
export const printOf = (token: string): string => createHash("sha256").update(token).digest("hex");
