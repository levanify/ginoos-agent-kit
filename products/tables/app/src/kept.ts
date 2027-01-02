/** What this server makes for itself once and keeps beside the database, for its owner's eyes only. */
import { dirname, join } from "node:path";
import { secretIn } from "@miso-agent-stack/product/effect/node";

/** What addresses of shared views are made with, if LINK_SECRET does not say. It is beside the database and not in it. */
export function linkSecretBeside(database: string): string {
  const file = `${database}.key`,
    secret = secretIn(file);
  if (secret.length < 32)
    throw new Error(`${file} has no secret in it. Delete it to get a new one`);
  return secret;
}
/** Signs in the one person who has this computer. */
export const ownerKeyBeside = (database: string) => secretIn(join(dirname(database), "owner-key"));
