import {
  readAccessSettings,
  connectAccess,
  createAgents,
  type AgentIdentity,
} from "@agent-access/client";
import type { DatabaseSync } from "node:sqlite";
import { CrmError } from "./client.js";

export interface Binding {
  issuer: string;
  project: string;
  organization: string;
}
export interface Delegation extends Binding {
  person: string;
  connection: string;
  trace?: string;
  write: boolean;
}

export function bind(db: DatabaseSync, binding: Binding) {
  const { issuer, project, organization } = binding;
  if (!issuer || !project || !organization) throw Error("Missing CRM binding");
  db.prepare("INSERT OR IGNORE INTO kit_workspace VALUES(1, ?, ?, ?)").run(
    issuer,
    project,
    organization,
  );
  verify(db, binding);
}

function verify(db: DatabaseSync, { issuer, project, organization }: Binding) {
  if (
    !db
      .prepare(
        "SELECT 1 FROM kit_workspace WHERE issuer=? AND project=? AND organization=?",
      )
      .get(issuer, project, organization)
  )
    throw Error(
      "CRM database is not bound to this Access organization and project",
    );
}

export function link(db: DatabaseSync, person: string, member: string) {
  if (
    !person ||
    !member ||
    !db
      .prepare(
        "INSERT INTO kit_people SELECT ?,id FROM members WHERE id=? AND token IS NOT NULL AND EXISTS (SELECT 1 FROM kit_workspace)",
      )
      .run(person, member).changes
  )
    throw Error("Bind the workspace and select an active member");
}

export function settings(env: NodeJS.ProcessEnv) {
  const credentials = readAccessSettings(env);
  const organization = env.CRM_ACCESS_ORGANIZATION;
  if (!credentials && !organization) return;
  if (!credentials || !organization)
    throw Error(
      "Set CRM_ACCESS_ORGANIZATION and all Agent Access settings together",
    );
  return {
    credentials,
    binding: { issuer: credentials.url, project: credentials.id, organization },
  };
}

export function delegation(binding: Binding, who: AgentIdentity): Delegation {
  if (
    !who.kit ||
    who.kit.personal ||
    who.organization !== binding.organization ||
    !who.principals.includes(`organization:${binding.organization}`) ||
    !who.scopes.includes("read")
  )
    throw new CrmError(403, "CRM unavailable");
  return {
    ...binding,
    person: who.person.id,
    connection: who.agent.id,
    write: who.scopes.includes("write"),
  };
}

export function managed(db: DatabaseSync, env: NodeJS.ProcessEnv) {
  const config = settings(env);
  if (!config) return;
  const { credentials, binding } = config;
  verify(db, binding);
  const origin = env.CRM_ORIGIN;
  if (
    !origin ||
    new URL(origin).origin !== origin ||
    !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin)
  )
    throw Error("Set CRM_ORIGIN to a canonical secure origin");
  const resource = origin + "/kit/mcp";
  const access = createAgents({
    access: connectAccess(credentials),
    resource,
    scopes: ["read", "write"],
  });
  return async (authorization: string) => {
    const who = await access.who(
      new Request(resource, { headers: { authorization } }),
    );
    if (who instanceof Response)
      throw new CrmError(401, "CRM sign-in required");
    return delegation(binding, who);
  };
}
